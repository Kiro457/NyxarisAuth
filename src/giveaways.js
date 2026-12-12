const { EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle } = require('discord.js');

const UNITS = { s: 1000, m: 60000, h: 3600000, d: 86400000, w: 604800000 };

// "1d12h", "30m", "2w" -> milliseconds (null when invalid).
function parseDuration(text) {
  const clean = String(text || '').toLowerCase().replace(/\s+/g, '');
  if (!/^(\d+[smhdw])+$/.test(clean)) return null;
  let total = 0;
  for (const [, n, u] of clean.matchAll(/(\d+)([smhdw])/g)) total += Number(n) * UNITS[u];
  return total;
}

function createGiveaways(ctx) {
  const { client, db, save, config, log, safeReply, embed, protection, buyer, flowRequest, flowProjects, createTicket } = ctx;
  const CLAIM_MS = Number(config.giveaway?.claimMinutes ?? 5) * 60000;
  const MIN_ENTRIES = 2;
  const LOW_ENTRY_EXTENSION_MS = 10 * 60000;
  const store = () => (db.giveaways ||= {});
  const typeOf = g => g.prizeType || (g.projectId != null ? 'key' : 'other');
  const lastEdit = new Map();
  const ending = new Set();
  const claiming = new Set();
  let timer = null;

  const requirementText = g => (g.requiredInvites ? `**${g.requiredInvites}+ invites** (checked when the giveaway ends)` : 'None');

  function panelEmbed(g) {
    const ended = g.ended;
    const lines = [
      ended ? '**This giveaway has ended.**' : 'Press the button below to enter.',
      `**Ends:** <t:${Math.floor(g.endsAt / 1000)}:${ended ? 'f' : 'R'}>`,
      `**Winners:** ${g.winnerCount}`,
      `**Rerolls:** ${Number(g.rerollCount || 0)}/3`,
      typeOf(g) === 'key' ? `**Prize type:** ${g.keyDays}-day key, sent to your DMs when you use /claim` : `**Prize type:** ${typeOf(g)} — a private claim ticket opens when you use /claim`,
      `**Claim:** winners must use /claim within ${Math.round(CLAIM_MS / 60000)} minutes or it is rerolled`,
      `**Requirement:** ${requirementText(g)}`,
      `**Entries:** ${g.entrants.length}`,
      `**Hosted by:** <@${g.hostId}>`
    ].filter(Boolean);
    if (ended) lines.push(`**Winner(s):** ${g.winners.length ? g.winners.map(id => `<@${id}>`).join(' ') : 'No valid winners'}`);
    return new EmbedBuilder().setColor(ended ? 0x57585C : 0xA30F2D).setTitle(`🎉 ${g.prize}`.slice(0, 256)).setDescription(lines.join('\n')).setTimestamp(g.endsAt);
  }

  const panelRow = g => new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`gw:enter:${g.id}`).setLabel(g.ended ? 'Ended' : 'Enter Giveaway').setEmoji('🎉').setStyle(ButtonStyle.Success).setDisabled(Boolean(g.ended)));

  async function fetchMessage(g) {
    const guild = client.guilds.cache.get(g.guildId);
    const channel = guild && await guild.channels.fetch(g.channelId).catch(() => null);
    const message = channel?.messages ? await channel.messages.fetch(g.id).catch(() => null) : null;
    return { guild, channel, message };
  }

  // Picks winners at random; the invite requirement is checked here, at draw time.
  async function pickWinners(g, count, exclude = []) {
    const guild = client.guilds.cache.get(g.guildId);
    const pool = g.entrants.filter(id => !exclude.includes(id));
    for (let n = pool.length - 1; n > 0; n--) { const k = Math.floor(Math.random() * (n + 1)); [pool[n], pool[k]] = [pool[k], pool[n]]; }
    const winners = []; const skipped = [];
    for (const id of pool) {
      if (winners.length >= count) break;
      const member = guild ? await guild.members.fetch(id).catch(() => null) : null;
      if (!member) { skipped.push(`<@${id}> (left the server)`); continue; }
      if (buyer.blacklistReason(g.guildId, id)) { skipped.push(`<@${id}> (blacklisted)`); continue; }
      const invites = protection.invitesOf(g.guildId, id).active;
      if (g.requiredInvites && invites < g.requiredInvites) { skipped.push(`<@${id}> (${Math.max(0, invites)}/${g.requiredInvites} invites)`); continue; }
      winners.push({ id, invites });
    }
    return { winners, skipped };
  }

  async function announce(g, channel, winners, skipped, rerolled) {
    const list = winners.map(w => `<@${w.id}>`).join(', ');
    const text = winners.length
      ? `🎉 Congratulations ${list} for winning the giveaway **${g.prize}**! Do \`/claim\` in chat within ${Math.round(CLAIM_MS / 60000)} minutes and you will receive the prize.`
      : `No valid winners for **${g.prize}**${g.requiredInvites ? ` (nobody met the ${g.requiredInvites} invite requirement)` : ''}.`;
    if (channel?.send) await channel.send({ content: text, allowedMentions: { users: winners.map(w => w.id) }, reply: { messageReference: g.id, failIfNotExists: false } }).catch(() => channel.send(text).catch(() => {}));
    if (skipped.length) await log(client.guilds.cache.get(g.guildId), `Giveaway "${g.prize}": skipped ${skipped.length} entrant(s): ${skipped.slice(0, 15).join(', ')}`);
  }

  // Winners get a limited time to /claim before they are replaced.
  function setDeadlines(g, ids) {
    g.deadlines ||= {};
    for (const id of ids) g.deadlines[id] = Date.now() + CLAIM_MS;
  }

  // Replaces winners who did not /claim in time.
  async function expireUnclaimed(g) {
    if (g.claimClosed || !Array.isArray(g.winners) || !g.winners.length) return;
    const late = g.winners.filter(id => !(g.claimed || {})[id] && (g.deadlines?.[id] ?? Infinity) <= Date.now());
    if (!late.length || ending.has(`x${g.id}`)) return;
    ending.add(`x${g.id}`);
    try {
      g.forfeited ||= [];
      g.rerolledOut ||= [];
      // Remove every expired winner before drawing replacements. Expired winners
      // are permanently excluded from this giveaway, including future auto-rerolls.
      g.winners = g.winners.filter(id => !late.includes(id));
      for (const id of late) {
        if (!g.forfeited.includes(id)) g.forfeited.push(id);
        if (!g.rerolledOut.includes(id)) g.rerolledOut.push(id);
      }
      const { channel, message } = await fetchMessage(g);
      const used = Number(g.rerollCount || 0);
      const rerollsLeft = Math.max(0, 3 - used);
      let winners = [], skipped = [];
      if (rerollsLeft > 0) {
        // Each automatic replacement round consumes one reroll, including a round with no eligible replacement.
        g.rerollCount = used + 1;
        const picked = await pickWinners(g, late.length, [...g.winners, ...g.forfeited, ...g.rerolledOut, ...Object.keys(g.claimed || {})]);
        winners = picked.winners;
        skipped = picked.skipped;
      }
      g.winners.push(...winners.map(w => w.id));
      setDeadlines(g, winners.map(w => w.id));
      const exhausted = winners.length === 0 && (Number(g.rerollCount || 0) >= 3 || rerollsLeft === 0);
      if (exhausted) {
        g.claimClosed = true;
        g.ended = true;
        g.endedAt = Date.now();
        g.winners = [];
      }
      save();
      if (message) await message.edit({ embeds: [panelEmbed(g)], components: [panelRow(g)] }).catch(() => {});
      const lateText = late.map(id => `<@${id}>`).join(', ');
      if (channel?.send) {
        if (winners.length) await channel.send({ content: `⏰ ${lateText} did not claim in time and has been removed from the winner list. Automatic reroll ${Number(g.rerollCount || 0)}/3.\n🎉 New winner(s): ${winners.map(w => `<@${w.id}>`).join(', ')} for **${g.prize}**! Use \`/claim\` within ${Math.round(CLAIM_MS / 60000)} minutes.`, allowedMentions: { users: winners.map(w => w.id) } }).catch(() => {});
        else if (exhausted) await channel.send({ content: 'No one claim the giveaway now over', allowedMentions: { parse: [] } }).catch(() => {});
        else await channel.send({ content: `⏰ ${lateText} did not claim in time and has been removed from the winner list. There are no other valid entrants left for **${g.prize}**.`, allowedMentions: { parse: [] } }).catch(() => {});
      }
      if (skipped.length) await log(client.guilds.cache.get(g.guildId), `Giveaway "${g.prize}" reroll: skipped ${skipped.slice(0, 15).join(', ')}`);
    } finally { ending.delete(`x${g.id}`); }
  }

  async function endGiveaway(g) {
    if (g.ended || ending.has(g.id)) return null;
    ending.add(g.id);
    try {
      const uniqueEntries = [...new Set(g.entrants || [])];
      if (uniqueEntries.length < MIN_ENTRIES) {
        const { channel, message } = await fetchMessage(g);
        g.endsAt = Date.now() + LOW_ENTRY_EXTENSION_MS;
        save();
        if (message) await message.edit({ embeds: [panelEmbed(g)], components: [panelRow(g)] }).catch(() => {});
        if (channel?.send) await channel.send({
          content: `⏳ Giveaway **${g.prize}** needs at least ${MIN_ENTRIES} entries before winners can be drawn. It currently has **${uniqueEntries.length}**. The giveaway remains open for another 10 minutes.`,
          allowedMentions: { parse: [] }
        }).catch(() => {});
        return { waitingForEntries: true, entries: uniqueEntries.length };
      }
      const { channel, message } = await fetchMessage(g);
      const { winners, skipped } = await pickWinners(g, g.winnerCount);
      g.ended = true; g.endedAt = Date.now(); g.winners = winners.map(w => w.id);
      setDeadlines(g, g.winners);
      save();
      if (message) await message.edit({ embeds: [panelEmbed(g)], components: [panelRow(g)] }).catch(() => {});
      await announce(g, channel, winners, skipped, false);
      return { winners, skipped };
    } finally { ending.delete(g.id); }
  }

  async function tick() {
    for (const g of Object.values(store())) {
      if (!g.ended && g.endsAt <= Date.now()) await endGiveaway(g).catch(err => console.error('Giveaway end failed:', err));
      else if (g.ended && !g.claimClosed && g.winners?.length) await expireUnclaimed(g).catch(err => console.error('Giveaway reroll failed:', err));
    }
  }
  const start = () => { if (!timer) { timer = setInterval(() => tick().catch(() => {}), 10000); tick().catch(() => {}); } };

  function autocomplete(interaction) {
    const typed = String(interaction.options.getFocused() || '').toLowerCase();
    const sub = interaction.options.getSubcommand(false);
    const list = Object.values(store()).filter(g => g.guildId === interaction.guildId && (sub === 'reroll' ? g.ended : sub === 'end' ? !g.ended : true))
      .filter(g => g.prize.toLowerCase().includes(typed) || g.id.includes(typed)).slice(0, 25)
      .map(g => ({ name: `${g.prize} (${g.ended ? 'ended' : 'running'})`.slice(0, 100), value: g.id }));
    return interaction.respond(list).catch(() => {});
  }

  async function handleCommand(i) {
    const sub = i.options.getSubcommand();
    if (sub === 'start') {
      const prize = i.options.getString('prize', true).trim();
      const duration = parseDuration(i.options.getString('duration', true));
      if (!duration || duration < 10000 || duration > 30 * 86400000) return safeReply(i, 'Duration must be between 10 seconds and 30 days, for example `30m`, `2h`, `1d12h`.');
      const channel = i.options.getChannel('channel') || i.channel;
      if (!channel?.send) return safeReply(i, 'I cannot post in that channel.');
      const projectName = i.options.getString('project'), keyDays = i.options.getInteger('key_days');
      const project = projectName ? flowProjects(i.guildId)[projectName.trim().toLowerCase()] : null;
      const prizeType = i.options.getString('prize_type') || (project ? 'key' : 'other');
      if (projectName && !project) return safeReply(i, 'Project not found.');
      if (prizeType === 'key' && (!project || !keyDays)) return safeReply(i, 'A key prize needs both `project` and `key_days`.');
      const g = {
        prizeType, projectId: prizeType === 'key' ? project.projectId : null, keyDays: prizeType === 'key' ? keyDays : null, claimed: {}, deadlines: {}, forfeited: [], rerolledOut: [], rerollCount: 0,
        id: '', guildId: i.guildId, channelId: channel.id, prize, hostId: i.user.id, endsAt: Date.now() + duration,
        winnerCount: i.options.getInteger('winners') ?? 1, requiredInvites: i.options.getInteger('required_invites') ?? 0,
        entrants: [], ended: false, winners: []
      };
      const message = await channel.send({ embeds: [panelEmbed(g)], components: [panelRow({ ...g, id: 'pending' })] }).catch(() => null);
      if (!message) return safeReply(i, 'I could not post in that channel. Check my permissions there.');
      g.id = message.id; store()[g.id] = g; save();
      await message.edit({ components: [panelRow(g)] }).catch(() => {});
      return safeReply(i, `Giveaway started in ${channel}: **${prize}**, ends <t:${Math.floor(g.endsAt / 1000)}:R>.`);
    }

    if (sub === 'list') {
      const rows = Object.values(store()).filter(g => g.guildId === i.guildId && !g.ended);
      if (!rows.length) return safeReply(i, 'No running giveaways.');
      return safeReply(i, { embeds: [embed('Running Giveaways', rows.slice(0, 15).map(g => `**${g.prize}** - ends <t:${Math.floor(g.endsAt / 1000)}:R> - ${g.entrants.length} entries - [jump](https://discord.com/channels/${g.guildId}/${g.channelId}/${g.id})`).join('\n'))] });
    }

    const g = store()[i.options.getString('giveaway', true)];
    if (!g || g.guildId !== i.guildId) return safeReply(i, 'Giveaway not found.');
    await i.deferReply({ ephemeral: true });

    if (sub === 'end') {
      if (g.ended) return safeReply(i, 'That giveaway already ended. Use `/giveaway reroll` to draw again.');
      const res = await endGiveaway(g);
      if (res?.waitingForEntries) return safeReply(i, `Not drawn yet: this giveaway needs at least ${MIN_ENTRIES} entries. It currently has ${res.entries}; it has been extended by 10 minutes.`);
      return safeReply(i, res ? `Giveaway ended. Winners: ${res.winners.length}.` : 'It is already being ended.');
    }

    if (sub === 'reroll') {
      if (!g.ended) return safeReply(i, 'That giveaway is still running. End it first.');
      const used = Number(g.rerollCount || 0);
      if (used >= 3) return safeReply(i, 'This giveaway has reached its maximum of 3 rerolls.');
      const count = i.options.getInteger('winners') ?? 1;
      const previousWinners = [...(g.winners || [])];
      const { channel, message } = await fetchMessage(g);
      g.rerolledOut ||= [];
      const excluded = [...previousWinners, ...(g.forfeited || []), ...g.rerolledOut, ...Object.keys(g.claimed || {})];
      const { winners, skipped } = await pickWinners(g, count, excluded);
      if (!winners.length) return safeReply(i, 'No other valid entrants were left. The current winners have not been changed.');
      g.rerolledOut.push(...previousWinners);
      g.winners = winners.map(w => w.id);
      g.rerollCount = used + 1;
      setDeadlines(g, g.winners);
      save();
      if (message) await message.edit({ embeds: [panelEmbed(g)], components: [panelRow(g)] }).catch(() => {});
      const previousText = previousWinners.length ? `Previous winner(s) removed: ${previousWinners.map(id => `<@${id}>`).join(', ')}.
` : '';
      if (channel?.send) await channel.send({ content: `${previousText}Reroll ${g.rerollCount}/3 for **${g.prize}**.`, allowedMentions: { parse: [] } }).catch(() => {});
      await announce(g, channel, winners, skipped, true);
      return safeReply(i, `Rerolled ${winners.length} winner(s). Previous winner(s) removed. Rerolls used: ${g.rerollCount}/3.`);
    }
  }

  async function handleComponent(i) {
    const g = store()[i.customId.split(':')[2]];
    if (!g || g.guildId !== i.guildId) return safeReply(i, 'This giveaway no longer exists.');
    if (g.ended || g.endsAt <= Date.now()) return safeReply(i, 'This giveaway has ended.');
    const blocked = buyer.blacklistReason(i.guildId, i.user.id);
    if (blocked) return safeReply(i, `You are blacklisted and cannot enter.\nReason: ${blocked}`);
    const idx = g.entrants.indexOf(i.user.id);
    if (idx >= 0) g.entrants.splice(idx, 1); else g.entrants.push(i.user.id);
    save();
    const now = Date.now();
    if (now - (lastEdit.get(g.id) || 0) > 5000) { lastEdit.set(g.id, now); await i.message?.edit({ embeds: [panelEmbed(g)] }).catch(() => {}); }
    const need = g.requiredInvites ? `\nRequirement: ${g.requiredInvites}+ invites, checked when the giveaway ends. You have ${Math.max(0, protection.invitesOf(i.guildId, i.user.id).active)} now.` : '';
    return safeReply(i, `${idx >= 0 ? 'You left the giveaway.' : 'You entered the giveaway. Good luck!'}${idx >= 0 ? '' : need}`);
  }

  const dayWord = n => `${n} day${n === 1 ? '' : 's'}`;

  // Post a public claim notice in the same channel where this giveaway was started.
  // Never include license keys or private claim details in the public announcement.
  async function announceClaim(g, user, extra = '') {
    const guild = client.guilds.cache.get(g.guildId);
    const channel = guild && await guild.channels.fetch(g.channelId).catch(() => null);
    if (!channel?.send) return;
    const suffix = extra ? `\n${extra}` : '';
    await channel.send({
      content: `🎉 <@${user.id}> has claimed the giveaway prize **${g.prize}**!${suffix}`,
      allowedMentions: { users: [user.id] },
      reply: { messageReference: g.id, failIfNotExists: false }
    }).catch(() => {});
  }

  // /claim: winners receive their prize; key prizes are created on FlowAuth and sent by DM.
  async function handleClaim(i) {
    if (!i.guildId || !i.guild) return safeReply(i, 'Use this command inside the server.');
    await i.deferReply({ ephemeral: true });
    const blocked = buyer.blacklistReason(i.guildId, i.user.id);
    if (blocked) return safeReply(i, `You are blacklisted and cannot claim prizes.\nReason: ${blocked}`);
    const all = Object.values(store()).filter(g => g.guildId === i.guildId && g.ended);
    const mine = all.filter(g => g.winners.includes(i.user.id) && !(g.claimed || {})[i.user.id] && (g.deadlines?.[i.user.id] ?? Infinity) > Date.now());
    if (!mine.length) {
      const missed = all.some(g => (g.forfeited || []).includes(i.user.id));
      return safeReply(i, missed ? `You did not claim in time, so your prize was rerolled to someone else. Winners have ${Math.round(CLAIM_MS / 60000)} minutes.` : 'You have no unclaimed giveaway prizes.');
    }
    const lines = [];
    for (const g of mine.slice(0, 5)) {
      const ck = `${g.id}:${i.user.id}`;
      if (claiming.has(ck)) { lines.push(`**${g.prize}**: already being processed.`); continue; }
      claiming.add(ck);
      try {
        g.claimed ||= {};
        if (typeOf(g) !== 'key') {
          const prizeType = String(typeOf(g) || 'other');
          const intro = `**Giveaway prize:** ${String(g.prize).slice(0, 180)}\n**Prize type:** ${prizeType}\n**Winner:** <@${i.user.id}>\n\nPlease coordinate with the winner here and arrange delivery of the prize.`;
          const res = await createTicket(i, i.guild, `Giveaway prize (${prizeType}): ${g.prize} - winner ${i.user.tag}`, true, null, intro);
          if (res?.error || !res?.channelId) { lines.push(`**${g.prize}**: ${res?.error || 'Could not create a claim ticket. Please contact staff.'}`); continue; }
          if (res.existing) {
            const existingChannel = await i.guild.channels.fetch(res.channelId).catch(() => null);
            if (existingChannel?.send) await existingChannel.send({
              content: `<@${i.user.id}> is also claiming a giveaway prize.\n**Prize:** ${String(g.prize).slice(0,180)}\n**Prize type:** ${prizeType}\nPlease coordinate delivery with the winner.`,
              allowedMentions: { users: [i.user.id] }
            }).catch(() => {});
          }
          g.claimed[i.user.id] = { at: Date.now(), ticket: res.channelId }; save();
          await log(i.guild, `${i.user.tag} claimed the ${prizeType} giveaway prize "${g.prize}" and a ticket was ${res.existing ? 'already open' : 'created'}: <#${res.channelId}>.`);
          await announceClaim(g, i.user, `Prize claim ticket: <#${res.channelId}>`);
          lines.push(`**${g.prize}**: ${res.existing ? 'you already have an open ticket' : 'your claim ticket was created'}: <#${res.channelId}>. Staff will arrange your prize there.`);
          continue;
        }
        const project = Object.values(flowProjects(i.guildId)).find(p => String(p.projectId) === String(g.projectId));
        if (!project) { lines.push(`**${g.prize}**: its project is no longer connected. Contact staff.`); continue; }
        const result = await flowRequest(`/projects/${project.projectId}/keys`, {
          count: 1, length: 32, tier: 'premium', duration_days: g.keyDays,
          note: `NYXARIS giveaway: ${i.user.username} (${i.user.id})`
        }, `nyxaris-giveaway:${ck}`);
        const created = Array.isArray(result.created) ? result.created[0] : null;
        const keyValue = created?.key_value || created?.key;
        if (!keyValue) throw new Error('FlowAuth returned no key value.');
        buyer.registerIssuedKey({ guildId: i.guildId, projectId: project.projectId, keyValue, keyId: created?.id ?? created?.key_id ?? created?._id ?? null, discordId: i.user.id, issuedBy: g.hostId, days: g.keyDays });
        db.buyerKeys[keyValue].redeemedAt = Date.now();
        g.claimed[i.user.id] = { at: Date.now(), keyValue }; save();
        const loader = buyer.loaderFor(i.guildId, project.projectId, keyValue);
        const text = `🎉 Your giveaway prize: **${g.prize}** (${dayWord(g.keyDays)})\nKey:\n\`\`\`\n${keyValue}\n\`\`\`${loader ? `Loader:\n\`\`\`lua\n${loader}\n\`\`\`` : ''}`;
        const sent = await i.user.send(text).then(() => true).catch(() => false);
        await log(i.guild, `${i.user.tag} claimed the giveaway key "${g.prize}" (${dayWord(g.keyDays)}).`);
        await announceClaim(g, i.user);
        lines.push(sent ? `**${g.prize}**: your key was sent to your DMs.` : `**${g.prize}**: I could not DM you (your DMs are closed), so here it is:\n${text}`);
      } catch (err) {
        console.error('Giveaway claim failed:', err);
        if (g.claimed) delete g.claimed[i.user.id];
        lines.push(`**${g.prize}**: could not create your key (${String(err.message || err).slice(0, 120)}). Try /claim again later.`);
      } finally { claiming.delete(ck); }
    }
    return safeReply(i, lines.join('\n\n'));
  }

  return { handleCommand, handleComponent, handleClaim, autocomplete, start };
}

module.exports = { createGiveaways, parseDuration };
