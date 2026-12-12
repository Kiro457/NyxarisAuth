const {
  EmbedBuilder, ActionRowBuilder, ButtonBuilder, ButtonStyle, PermissionsBitField
} = require('discord.js');

function createRewards(ctx) {
  const { db, save, flowRequest, flowProjects, isFlowManager, safeReply, embed, log, protection, buyer, createTicket } = ctx;
  const inflight = new Set();
  const cooldown = new Map();
  const throttled = id => { const now = Date.now(); if (now - (cooldown.get(id) || 0) < 3000) return true; cooldown.set(id, now); return false; };

  const configs = guildId => ((db.inviteRewards ||= {})[guildId] ||= {});
  const projectById = (guildId, id) => Object.values(flowProjects(guildId)).find(p => String(p.projectId) === String(id));
  const dayWord = n => `${n} day${n === 1 ? '' : 's'}`;

  function panelPayload(cfg, project) {
    const hub = cfg.hubName;
    const e = new EmbedBuilder().setColor(0x2B2D31)
      .setTitle(`${hub.toUpperCase()} REWARDS`)
      .setDescription([
        `**Invite ${cfg.requirement} people, get ${dayWord(cfg.days)} free.**`,
        hub, '',
        `Claimable once. ${cfg.requirement * 2} invites is still ${dayWord(cfg.days)}, it doesn't stack.`,
        "Alts don't count, I check.", '',
        `**Reward**\n${dayWord(cfg.days)} ${hub} key`, '',
        `**Requirement**\n${cfg.requirement} tracked invites`
      ].join('\n'));
    if (cfg.imageUrl) e.setImage(cfg.imageUrl);
    const id = project.projectId;
    const btn = (action, label, style) => new ButtonBuilder().setCustomId(`invite:${action}:${id}`).setLabel(label).setStyle(style);
    return {
      embeds: [e],
      components: [new ActionRowBuilder().addComponents(
        btn('claim', 'Claim Key', ButtonStyle.Success), btn('link', 'Get Invite Link', ButtonStyle.Primary),
        btn('check', 'Check My Invites', ButtonStyle.Secondary), btn('board', 'Leaderboard', ButtonStyle.Secondary),
        new ButtonBuilder().setCustomId(`invite:buy:${id}:${cfg.salesPanelId}`).setLabel('Buy Script').setEmoji('🛒').setStyle(ButtonStyle.Success))]
    };
  }

  async function handleCommand(i, server) {
    if (!isFlowManager(i)) return safeReply(i, 'Only bot admins can publish the rewards panel.');
    const project = flowProjects(i.guildId)[String(i.options.getString('project', true)).trim().toLowerCase()];
    if (!project) return safeReply(i, 'Project not found. Connect it first with `/setup-script`.');
    const imageUrl = i.options.getString('image_url');
    if (imageUrl) { let ok = false; try { ok = new URL(imageUrl).protocol === 'https:'; } catch {} if (!ok) return safeReply(i, 'The image URL must be a valid https link.'); }
    // Bind this Freehub panel to the exact sales panel that was configured when it was published.
    // This prevents Buy Script from opening a ticket for a different product if multiple scripts exist.
    const salesPanel = Object.entries(db.ticketPanels || {})
      .filter(([, p]) => p.guildId === i.guildId)
      .sort((a, b) => (b[1].createdAt || 0) - (a[1].createdAt || 0))[0];
    if (!salesPanel) {
      return safeReply(i, 'Publish a script sales panel first with `/ticket-panel`. The Freehub Buy Script button needs its price, payment instructions, buyer rules and ticket role.');
    }
    const cfg = {
      requirement: i.options.getInteger('invites') ?? 5, days: i.options.getInteger('days') ?? 3,
      hubName: (i.options.getString('hub_name') || project.name).slice(0, 80), imageUrl: imageUrl || '', channelId: null,
      salesPanelId: salesPanel[0]
    };
    const channel = i.options.getChannel('channel') || i.channel;
    if (!channel?.isTextBased() || !channel.send) return safeReply(i, 'I cannot post in that channel.');
    cfg.channelId = channel.id;
    configs(i.guildId)[project.projectId] = cfg; save();
    await channel.send(panelPayload(cfg, project));
    return safeReply(i, `Rewards panel published in ${channel}: ${cfg.requirement} invites = ${dayWord(cfg.days)}.`);
  }

  async function handleComponent(i) {
    const [, action, projectId, salesPanelId] = i.customId.split(':');
    if (!i.guildId || !i.guild) return safeReply(i, 'This only works inside a server.');
    const project = projectById(i.guildId, projectId), cfg = configs(i.guildId)[projectId];
    if (!project || !cfg) return safeReply(i, 'This panel is no longer configured.');
    const blocked = buyer.blacklistReason(i.guildId, i.user.id);
    if (blocked) return safeReply(i, `You are blacklisted and cannot use this panel.\nReason: ${blocked}`);
    if (throttled(i.user.id)) return safeReply(i, 'Slow down a little and try again.');
    await i.deferReply({ ephemeral: true });

    if (action === 'buy') {
      const linkedPanelId = salesPanelId || cfg.salesPanelId;
      const salesPanel = linkedPanelId ? db.ticketPanels?.[linkedPanelId] : null;
      if (!salesPanel || salesPanel.guildId !== i.guildId) {
        return safeReply(i, 'The sales details for this Freehub panel are unavailable. Ask staff to publish a new `/ticket-panel` and `/freehub-panel`.');
      }
      if (typeof createTicket !== 'function') return safeReply(i, 'Purchase tickets are unavailable right now. Please contact staff.');
      const topic = `Purchase request: ${salesPanel.script} (${salesPanel.price})`;
      const result = await createTicket(i, i.guild, topic, true, salesPanel);
      if (result?.error) return safeReply(i, result.error);
      if (result?.existing) return safeReply(i, `You already have an open ticket: <#${result.channelId}>`);
      if (!result?.channelId) return safeReply(i, 'The purchase ticket could not be created. Please contact staff.');
      return safeReply(i, `Your purchase ticket has been created: <#${result.channelId}>. The ticket contains the script price, payment instructions and buyer rules.`);
    }

    if (action === 'check') {
      const v = protection.invitesOf(i.guildId, i.user.id);
      const claimed = db.inviteClaims?.[`${i.guildId}:${projectId}:${i.user.id}`];
      return safeReply(i, { embeds: [embed('Your Invites', [
        `**Progress:** ${Math.min(v.active, cfg.requirement)}/${cfg.requirement} tracked invites (${v.active} active)`,
        `**Joined:** ${v.joined} | **Left:** ${v.left} | **Fake (new accounts):** ${v.fake}`,
        claimed ? '\nYou already claimed your key.' : (v.active >= cfg.requirement ? '\nYou can claim your key now.' : `\nYou need ${cfg.requirement - v.active} more.`)
      ].join('\n'))] });
    }

    if (action === 'board') {
      const rows = protection.leaderboardRows(i.guildId);
      if (!rows.length) return safeReply(i, 'No invites have been tracked yet.');
      const medals = ['🥇', '🥈', '🥉'];
      return safeReply(i, { embeds: [embed('Invite Leaderboard', rows.map((r, n) => `${medals[n] || `**${n + 1}.**`} <@${r.id}> - **${r.active}** invites`).join('\n'))] });
    }

    if (action === 'link') {
      const store = ((db.userInvites ||= {})[i.guildId] ||= {});
      let code = store[i.user.id];
      const channel = await i.guild.channels.fetch(cfg.channelId).catch(() => null);
      const existing = code ? await i.guild.invites.fetch(code).catch(() => null) : null;
      if (!existing) {
        const me = i.guild.members.me;
        if (!channel?.createInvite || !me?.permissionsIn(channel).has(PermissionsBitField.Flags.CreateInstantInvite))
          return safeReply(i, 'I cannot create invites in the rewards channel. Ask staff to give me Create Invite there.');
        const inv = await channel.createInvite({ maxAge: 0, maxUses: 0, unique: true, reason: `Invite link for ${i.user.tag}` }).catch(() => null);
        if (!inv) return safeReply(i, 'Could not create your invite link. Try again later.');
        code = inv.code; store[i.user.id] = code;
        protection.registerInviteOwner(i.guildId, code, i.user.id);
        save();
      }
      return safeReply(i, `Your personal invite link:\nhttps://discord.gg/${code}\n\nShare it. Every member who joins with it counts for you.`);
    }

    if (action === 'claim') {
      const claimKey = `${i.guildId}:${projectId}:${i.user.id}`;
      const claims = (db.inviteClaims ||= {});
      if (claims[claimKey]) {
        protection.resetInvites(i.guildId, i.user.id);
        return safeReply(i, 'You already claimed your key. It can only be claimed once, so your invites were reset.');
      }
      if (inflight.has(claimKey)) return safeReply(i, 'Your claim is already being processed.');
      const v = protection.invitesOf(i.guildId, i.user.id);
      if (v.active < cfg.requirement)
        return safeReply(i, `You have **${Math.max(0, v.active)}/${cfg.requirement}** tracked invites. You need ${cfg.requirement - Math.max(0, v.active)} more.\nAlts, new accounts and members who left don't count.`);
      inflight.add(claimKey);
      try {
        const result = await flowRequest(`/projects/${project.projectId}/keys`, {
          count: 1, length: 32, tier: 'premium', duration_days: cfg.days,
          note: `NYXARIS invite reward: ${i.user.username} (${i.user.id})`
        }, `nyxaris-invite:${claimKey}`);
        const created = Array.isArray(result.created) ? result.created[0] : null;
        const keyValue = created?.key_value || created?.key;
        if (!keyValue) throw new Error('FlowAuth returned no key value.');
        buyer.registerIssuedKey({ guildId: i.guildId, projectId: project.projectId, keyValue, keyId: created?.id ?? created?.key_id ?? created?._id ?? null, discordId: i.user.id, issuedBy: null, days: cfg.days });
        db.buyerKeys[keyValue].redeemedAt = Date.now();
        claims[claimKey] = { keyValue, claimedAt: Date.now(), invites: v.active };
        protection.resetInvites(i.guildId, i.user.id);
        save();
        await log(i.guild, `${i.user.tag} claimed a ${dayWord(cfg.days)} ${project.name} key with ${v.active} invites.`);
        const loader = buyer.loaderFor(i.guildId, project.projectId, keyValue);
        return safeReply(i, `Here is your **${dayWord(cfg.days)}** ${cfg.hubName} key:\n\`\`\`\n${keyValue}\n\`\`\`${loader ? `Loader:\n\`\`\`lua\n${loader}\n\`\`\`` : ''}Your invites were reset. This reward can only be claimed once.`);
      } catch (err) {
        console.error('Invite claim failed:', err);
        return safeReply(i, `Could not create your key right now: ${String(err.message || err).slice(0, 200)}\nYour invites were not used. Try again later.`);
      } finally { inflight.delete(claimKey); }
    }
  }

  return { handleCommand, handleComponent };
}

module.exports = { createRewards };
