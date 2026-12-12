
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const http = require('node:http');
const {
  Client, GatewayIntentBits, Partials, Events, EmbedBuilder,
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType,
  PermissionsBitField, AttachmentBuilder
} = require('discord.js');
const { db, save } = require('./src/store');
const { commands, commandPerms } = require('./src/commands');
const { createBuyer } = require('./src/buyer');
const { createProtection } = require('./src/protection');
const { createRewards } = require('./src/rewards');
const { createGiveaways } = require('./src/giveaways');
const { createHwidTracker } = require('./src/hwid');

const configPath = path.join(__dirname, 'config.json');
let config = JSON.parse(fs.readFileSync(configPath, 'utf8'));
const TOKEN = process.env.DISCORD_TOKEN;
const CLIENT_ID = process.env.CLIENT_ID;
const OWNER_ID = process.env.OWNER_ID || config.ownerId;
const BRAND = config.brand || 'NYXARIS';
const COLOR = 0xA30F2D;
const FLOWAUTH_API = 'https://flowauth.net/v1';

if (!TOKEN) {
  console.error('STARTUP ERROR: DISCORD_TOKEN is missing. Add it in your hosting environment variables.');
  process.exit(1);
}

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers,
    GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildModeration, GatewayIntentBits.GuildInvites
  ],
  partials: [Partials.Channel, Partials.Message, Partials.GuildMember]
});

const isOwner = id => Boolean(OWNER_ID && OWNER_ID !== 'PUT_OWNER_DISCORD_ID_HERE' && id === OWNER_ID);
function hasAdminRole(i) {
  const ids = db.adminRoles?.[i?.guildId];
  if (!ids?.length) return false;
  const roles = i.member?.roles;
  return ids.some(r => (Array.isArray(roles) ? roles.includes(r) : roles?.cache?.has(r)));
}
const isBotAdmin = (id, i) => isOwner(id) || (Array.isArray(db.admins) && db.admins.includes(id)) || hasAdminRole(i);
const embed = (title, description) => new EmbedBuilder()
  .setColor(COLOR).setTitle(String(title || BRAND).slice(0,256))
  .setDescription(String(description || '\u200b').slice(0,4000))
  .setFooter({ text: BRAND }).setTimestamp();

async function safeReply(interaction, content, ephemeral = true) {
  const payload = typeof content === 'string' ? { content, ephemeral } : { ...content, ephemeral };
  try {
    if (interaction.deferred || interaction.replied) return await interaction.followUp(payload);
    return await interaction.reply(payload);
  } catch (err) {
    console.error('Could not reply to interaction:', err.message);
  }
}
function guildOnly(i) {
  return Boolean(i.guildId && i.guild);
}
async function fetchLogChannel(guild) {
  if (!guild || !config.logChannelId) return null;
  const channel = await guild.channels.fetch(config.logChannelId).catch(() => null);
  return channel?.isTextBased() ? channel : null;
}
async function log(guild, text, attachment = null) {
  const channel = await fetchLogChannel(guild);
  if (!channel) return;
  const payload = { embeds: [embed('Server Log', text)] };
  if (attachment) payload.files = [attachment];
  await channel.send(payload).catch(err => console.error('Log send failed:', err.message));
}
function economy(id) {
  db.economy[id] ||= { balance: 0, lastDaily: 0 };
  return db.economy[id];
}
function flowSettings(guildId) {
  db.flowSettings ||= {};
  db.flowSettings[guildId] ||= { managerRoleId: '' };
  return db.flowSettings[guildId];
}
function flowProjects(guildId) {
  db.flowProjects ||= {};
  db.flowProjects[guildId] ||= {};
  return db.flowProjects[guildId];
}
function flowKey(name) { return String(name || '').trim().toLowerCase(); }
function isFlowManager(i) {
  if (isBotAdmin(i.user.id, i)) return true;
  if (db.commandGrants?.[i.guildId]?.[i.user.id]?.includes(i.commandName)) return true;
  const roleId = flowSettings(i.guildId).managerRoleId;
  const roles = i.member?.roles;
  return Boolean(roleId && (Array.isArray(roles) ? roles.includes(roleId) : roles?.cache?.has(roleId)));
}
async function flowRequest(pathname, body, idempotencyKey, method) {
  const token = process.env.FLOWAUTH_API_TOKEN || process.env.FLOWAUTH_API_KEY;
  if (!token) throw new Error('FLOWAUTH_API_TOKEN is missing in hosting environment variables.');
  const response = await fetch(`${FLOWAUTH_API}${pathname}`, {
    method: method || (body ? 'POST' : 'GET'),
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(idempotencyKey ? { 'X-Idempotency-Key': idempotencyKey } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(15000)
  });
  const raw = await response.text();
  let data; try { data = raw ? JSON.parse(raw) : {}; } catch { data = { message: raw.slice(0,500) }; }
  if (!response.ok) throw new Error(`FlowAuth API returned HTTP ${response.status}: ${data.message || data.error || 'Request failed'}`);
  return data;
}
// Unbinds all devices on a FlowAuth key: POST /v1/keys/{keyId}/reset-hwid with an empty JSON body.
async function resetFlowAuthHwid(keyId) {
  return flowRequest(`/keys/${encodeURIComponent(keyId)}/reset-hwid`, {}, null, 'POST');
}
const protection = createProtection({ client, db, save, config, embed, log, safeReply, isBotAdmin });
protection.register();
const buyer = createBuyer({ db, save, config, flowRequest, resetFlowAuthHwid, flowProjects, isFlowManager, safeReply, embed, log });
const rewards = createRewards({ db, save, flowRequest, flowProjects, isFlowManager, safeReply, embed, log, protection, buyer, createTicket: createTicketFor });
const giveaways = createGiveaways({ client, db, save, config, log, safeReply, embed, protection, buyer, flowRequest, flowProjects, createTicket: createTicketFor });
const hwidTracker = createHwidTracker({ client, db, save });
function isStaff(i) {
  const ticket = db.tickets?.[i.channelId];
  const allowed = ticket?.accessRoleIds || [];
  return isBotAdmin(i.user.id, i) ||
    Boolean(i.memberPermissions?.has(PermissionsBitField.Flags.ManageChannels)) ||
    Boolean(config.ticketStaffRoleId && i.member?.roles?.cache?.has(config.ticketStaffRoleId)) ||
    allowed.some(roleId => i.member?.roles?.cache?.has(roleId));
}
function ticketData(channelId) { return db.tickets[channelId] || null; }
async function transcript(channel) {
  const all = [];
  let before;
  // Fetch up to 2,000 messages in pages so longer support conversations are retained.
  for (let page = 0; page < 20; page++) {
    const batch = await channel.messages.fetch({ limit: 100, ...(before ? { before } : {}) }).catch(() => null);
    if (!batch?.size) break;
    all.push(...batch.values());
    before = batch.last().id;
    if (batch.size < 100) break;
  }
  all.sort((a,b)=>a.createdTimestamp-b.createdTimestamp);
  const lines = all.map(m => {
    const stamp = new Date(m.createdTimestamp).toISOString();
    const author = m.author?.tag || 'Unknown';
    const body = m.content || '[no text]';
    const attachments = [...(m.attachments?.values?.() || [])].map(a => `Attachment: ${a.name || 'file'} — ${a.url}`);
    return [`[${stamp}] ${author} (${m.author?.id || 'unknown'}): ${body}`, ...attachments].join('\n');
  });
  return Buffer.from(lines.join('\n\n') || 'No messages.', 'utf8');
}
async function sendTranscriptWebhook(channel, data, buffer, closer) {
  const webhookUrl = process.env.TICKET_TRANSCRIPT_WEBHOOK_URL;
  if (!webhookUrl) return false;
  let parsed;
  try { parsed = new URL(webhookUrl); } catch { throw new Error('TICKET_TRANSCRIPT_WEBHOOK_URL is not a valid URL.'); }
  if (parsed.protocol !== 'https:' || parsed.hostname !== 'discord.com' || !parsed.pathname.startsWith('/api/webhooks/')) {
    throw new Error('Transcript webhook must be a Discord HTTPS webhook URL.');
  }
  const form = new FormData();
  const filename = `${channel.name}-transcript.txt`.replace(/[^a-zA-Z0-9._-]/g, '_').slice(0, 90);
  form.append('payload_json', JSON.stringify({
    username: 'NYXARIS Ticket Transcripts',
    content: `**Ticket transcript**\nServer: ${channel.guild.name} (${channel.guild.id})\nChannel: #${channel.name} (${channel.id})\nCreator: <@${data.userId}> (${data.userId})\nClosed by: <@${closer.id}> (${closer.id})`,
    allowed_mentions: { parse: [] }
  }));
  form.append('files[0]', new Blob([buffer], { type: 'text/plain; charset=utf-8' }), filename);
  const response = await fetch(`${webhookUrl}${parsed.search ? '&' : '?'}wait=true`, {
    method: 'POST', body: form, signal: AbortSignal.timeout(20000)
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new Error(`Transcript webhook returned HTTP ${response.status}: ${detail}`);
  }
  return true;
}
async function closeTicket(i) {
  const data = ticketData(i.channelId);
  if (!data) return safeReply(i, 'This channel is not a tracked NYXARIS ticket.');
  if (i.user.id !== data.userId && !isStaff(i)) return safeReply(i, 'Only the ticket creator or support staff can close this ticket.');
  await safeReply(i, 'Ticket will close in 5 seconds. Transcript will be archived automatically.', false);
  const channel = i.channel;
  setTimeout(async () => {
    try {
      const buffer = await transcript(channel);
      const file = new AttachmentBuilder(buffer, { name: `${channel.name}-transcript.txt` });
      await log(channel.guild, `Ticket ${channel.name} closed. Creator: <@${data.userId}>`, file);
      if (process.env.TICKET_TRANSCRIPT_WEBHOOK_URL) {
        await sendTranscriptWebhook(channel, data, buffer, i.user);
        console.log(`Ticket transcript sent to webhook for ${channel.id}.`);
      } else {
        console.warn('TICKET_TRANSCRIPT_WEBHOOK_URL is not set; transcript was only sent to the configured server log channel.');
      }
    } catch (err) {
      console.error('Ticket transcript archive failed:', err.message);
    }
    delete db.tickets[channel.id];
    save();
    await channel.delete('Ticket closed').catch(err => console.error('Ticket delete failed:', err.message));
  }, 5000);
}
async function registerCommands() {
  if (!CLIENT_ID) {
    console.warn('CLIENT_ID is missing; slash command registration skipped. Set CLIENT_ID to your Discord application ID.');
    return;
  }
  const { REST, Routes } = require('discord.js');
  const rest = new REST({ version: '10' }).setToken(TOKEN);
  const body = commands.map(c => c.toJSON());
  if (process.env.GUILD_ID) {
    await rest.put(Routes.applicationGuildCommands(CLIENT_ID, process.env.GUILD_ID), { body });
    console.log(`Registered ${body.length} guild slash commands.`);
  } else {
    await rest.put(Routes.applicationCommands(CLIENT_ID), { body });
    console.log(`Registered ${body.length} global slash commands. Global updates can take a while.`);
  }
}

client.once(Events.ClientReady, async readyClient => {
  console.log(`NYXARIS online as ${readyClient.user.tag}`);
  for (const guild of readyClient.guilds.cache.values()) {
    await protection.primeInvites(guild);
  }
  giveaways.start();
  buyer.startExpiryMonitor(readyClient);
  refreshDiscountPanels(readyClient).catch(err => console.error('Discount expiry sync failed:', err.message));
  setInterval(() => refreshDiscountPanels(readyClient).catch(err => console.error('Discount expiry sync failed:', err.message)), 60_000);
});

client.on(Events.GuildMemberAdd, async member => {
  try {
    // Prefer the per-server setting; keep the old global setting as a migration fallback.
    const configuredRoleId = config.autoRoleIds ? (config.autoRoleIds[member.guild.id] || '') : (config.autoRoleId || '');
    if (configuredRoleId) {
      const role = await member.guild.roles.fetch(configuredRoleId).catch(err => {
        console.error(`[Auto-role] Could not fetch configured role ${configuredRoleId} in ${member.guild.name}:`, err.message);
        return null;
      });
      const me = await member.guild.members.fetchMe().catch(() => member.guild.members.me);
      if (!role) {
        console.error(`[Auto-role] Configured role ${configuredRoleId} was not found in ${member.guild.name}. Run /autorole-set again.`);
      } else if (role.managed || !me?.permissions.has(PermissionsBitField.Flags.ManageRoles) || role.position >= me.roles.highest.position) {
        console.error(`[Auto-role] Cannot assign ${role.name} in ${member.guild.name}. Check Manage Roles permission and move the bot role above the target role.`);
      } else {
        await member.roles.add(role, 'NYXARIS automatic role');
        console.log(`[Auto-role] Assigned ${role.name} to ${member.user.tag} in ${member.guild.name}.`);
      }
    }
    if (config.welcomeChannelId) {
      const channel = await member.guild.channels.fetch(config.welcomeChannelId).catch(() => null);
      if (channel?.isTextBased()) await channel.send({ embeds: [embed('Welcome!', `Welcome ${member} to **${member.guild.name}**! You are member **${member.guild.memberCount}**.`)] }).catch(()=>{});
    }
    const inviterId = await protection.onMemberJoin(member);
    if (inviterId) {
      db.inviteCounts[inviterId] = (db.inviteCounts[inviterId] || 0) + 1;
      economy(inviterId).balance += Number(config.inviteReward || 100);
      save();
    }
  } catch (err) { console.error('GuildMemberAdd handler failed:', err); }
});

client.on(Events.GuildMemberRemove, async member => {
  try {
    protection.onMemberLeave(member);
    if (config.goodbyeChannelId) {
      const channel = await member.guild.channels.fetch(config.goodbyeChannelId).catch(() => null);
      if (channel?.isTextBased()) await channel.send({ embeds: [embed('Goodbye', `**${member.user.tag}** has left the server.`)] }).catch(()=>{});
    }
  } catch (err) { console.error('Goodbye handler failed:', err); }
});

client.on(Events.MessageCreate, async message => {
  if (!message.guild || message.author.bot) return;
  try {
    // AFK is server-wide: any message by the AFK member in any channel clears it.
    db.afk ||= {};
    const guildAfk = (db.afk[message.guild.id] ||= {});
    const ownAfk = guildAfk[message.author.id];
    if (ownAfk) {
      delete guildAfk[message.author.id];
      save();
      await message.reply(`Welcome back, ${message.author}! Your AFK status has been cleared.`).catch(()=>{});
    }

    // Notify when a message mentions someone who is currently AFK.
    const notified = new Set();
    for (const [userId, afkData] of Object.entries(guildAfk)) {
      if (!message.mentions.users.has(userId) || notified.has(userId)) continue;
      notified.add(userId);
      const reason = String(afkData?.reason || 'No reason provided').slice(0, 300);
      await message.reply(`<@${userId}> is currently AFK: **${reason}**`).catch(()=>{});
    }

    if (await protection.handleMessage(message)) return;
    const prefix = config.prefix || '!';
    if (message.content.startsWith(prefix)) {
      const [command, ...args] = message.content.slice(prefix.length).trim().split(/\s+/);
      if (command === 'ping') return message.reply(`Pong! ${client.ws.ping}ms`).catch(()=>{});
      if (command === 'help') return message.reply({ embeds: [embed('NYXARIS Help', 'Use `/help` to see all slash commands. Prefix shortcuts: `!help`, `!ping`, `!avatar [@user]`.')] }).catch(()=>{});
      if (command === 'avatar') {
        const user = message.mentions.users.first() || message.author;
        return message.reply({ embeds: [embed(`${user.username}'s Avatar`, user.displayAvatarURL({ size: 1024 }))] }).catch(()=>{});
      }
    }
  } catch (err) { console.error('MessageCreate handler failed:', err); }
});


function discountPanelEmbed(panel, expired = false) {
  const expiry = Math.floor(Number(panel.expiresAt) / 1000);
  const originalPrice = String(panel.originalPrice ?? panel.price ?? 'Not specified');
  const discountPrice = String(panel.discountPrice ?? panel.discountedPrice ?? 'Not specified');
  const money = value => `${String(panel.currency || '').trim()} ${String(value || '').trim()}`.trim() || 'Not specified';
  const description = expired
    ? 'This discount has ended. The purchase button is no longer available.'
    : `Limited-time offer. Open a ticket to ask about this discount and purchase the license.\n\n**Ends:** <t:${expiry}:F> (<t:${expiry}:R>)`;
  return new EmbedBuilder().setColor(expired ? 0x6b7280 : 0xA30F2D)
    .setTitle(expired ? `Discount ended — ${panel.projectName}` : `Limited offer — ${panel.projectName}`)
    .setDescription(description)
    .addFields(
      { name: 'Project', value: String(panel.projectName || 'Unknown'), inline: true },
      { name: 'Key duration', value: String(panel.keyDuration || 'Lifetime').toUpperCase(), inline: true },
      { name: 'Discount price', value: money(discountPrice), inline: true },
      { name: 'Original price', value: money(originalPrice), inline: true },
      { name: 'Offer expires', value: `<t:${expiry}:F>`, inline: false }
    ).setFooter({ text: expired ? 'NYXARIS • Offer expired' : 'NYXARIS • Open a ticket for offer details' });
}

async function refreshDiscountPanels(readyClient) {
  db.discountPanels ||= {};
  let changed = false;
  for (const panel of Object.values(db.discountPanels)) {
    if (!panel || Number(panel.expiresAt) > Date.now()) continue;
    if (panel.status !== 'expired') { panel.status = 'expired'; changed = true; }
    if (panel.messageExpiredAt || !panel.messageId) continue;
    const guild = await readyClient.guilds.fetch(panel.guildId).catch(() => null);
    const channel = guild ? await guild.channels.fetch(panel.channelId).catch(() => null) : null;
    const message = channel?.messages ? await channel.messages.fetch(panel.messageId).catch(() => null) : null;
    if (message) {
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`nyx-discount-open:${panel.id}`).setLabel('Discount ended').setStyle(ButtonStyle.Secondary).setDisabled(true)
      );
      await message.edit({ embeds: [discountPanelEmbed(panel, true)], components: [row] });
      panel.messageExpiredAt = Date.now();
      changed = true;
    }
  }
  if (changed) save();
}

async function createTicketFor(interaction, server, topic = 'Not specified', silent = false, panel = null, supportIntro = '') {
  const already = Object.entries(db.tickets).find(([id,t]) => t.guildId === interaction.guildId && t.userId === interaction.user.id);
  if (already) return silent ? { channelId: already[0], existing: true } : safeReply(interaction, `You already have an open ticket: <#${already[0]}>`);
  const me = server.members.me;
  if (!me?.permissions.has(PermissionsBitField.Flags.ManageChannels)) return silent ? { error: 'I need Manage Channels permission to create tickets.' } : safeReply(interaction, 'I need Manage Channels permission to create tickets.');
  const safeName = interaction.user.username.toLowerCase().replace(/[^a-z0-9]/g,'').slice(0,16) || 'member';
  const safeScript = panel ? String(panel.projectName || panel.script || 'script').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 32) : '';
  const ticketChannelName = panel
    ? `purchase-${safeScript || 'script'}-${safeName}`.slice(0, 90)
    : `ticket-${safeName}`.slice(0, 90);
  const overwrites = [
    { id: interaction.guildId, deny: [PermissionsBitField.Flags.ViewChannel] },
    { id: interaction.user.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ReadMessageHistory] },
    { id: me.id, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ReadMessageHistory, PermissionsBitField.Flags.ManageChannels] }
  ];
  const accessRoleIds = [...new Set([...(config.supportRoleId ? [config.supportRoleId] : []), ...(panel?.accessRoleIds || [])])];
  for (const roleId of accessRoleIds) overwrites.push({ id: roleId, allow: [PermissionsBitField.Flags.ViewChannel, PermissionsBitField.Flags.SendMessages, PermissionsBitField.Flags.ReadMessageHistory] });
  const parent = config.ticketCategoryId ? await server.channels.fetch(config.ticketCategoryId).catch(()=>null) : null;
  const channel = await server.channels.create({
    name: ticketChannelName, type: ChannelType.GuildText,
    ...(parent?.type === ChannelType.GuildCategory ? { parent: parent.id } : {}),
    permissionOverwrites: overwrites, topic: `NYXARIS support ticket for ${interaction.user.tag}`
  });
  const isGiveawayClaim = !panel && String(topic).toLowerCase().startsWith('giveaway prize');
  db.tickets[channel.id] = { userId: interaction.user.id, guildId: interaction.guildId, createdAt: Date.now(), claimedBy: null, accessRoleIds, type: panel ? 'purchase' : (isGiveawayClaim ? 'giveaway' : 'support'), script: panel ? String(panel.projectName || panel.script || 'Unknown') : null, price: panel ? (panel.type === 'discount' ? `${String(panel.currency || '').trim()} ${String(panel.discountPrice || '')}`.trim() : String(panel.discountedPrice ?? panel.price ?? 'Not specified')) : null, giveawayClaim: isGiveawayClaim ? { topic: String(topic).slice(0, 300), details: String(supportIntro || '').slice(0, 1500) } : null, salesPanelId: panel?.id || null, discountPanelId: panel?.type === 'discount' ? panel.id : null, discountDetails: panel?.type === 'discount' ? { projectName: panel.projectName, keyDuration: panel.keyDuration, originalPrice: panel.originalPrice, discountPrice: panel.discountPrice, currency: panel.currency, expiresAt: panel.expiresAt } : null };
  save();
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId('nyx-ticket-claim').setLabel('Claim').setStyle(ButtonStyle.Primary),
    new ButtonBuilder().setCustomId('nyx-ticket-close').setLabel('Close').setStyle(ButtonStyle.Danger)
  );
  const ticketDescription = isGiveawayClaim
    ? `${String(supportIntro || 'Giveaway prize claim').slice(0,1500)}\n\nA staff member will coordinate delivery of this prize with the winner.`
    : panel?.type === 'discount'
    ? `**Project:** ${String(panel.projectName || 'Unknown')}\n**Key duration:** ${String(panel.keyDuration || 'Lifetime').toUpperCase()}\n**Original price:** ${String(panel.currency || '')} ${String(panel.originalPrice ?? panel.price ?? 'Not specified')}\n**Discount price:** ${String(panel.currency || '')} ${String(panel.discountPrice ?? panel.discountedPrice ?? 'Not specified')}\n**Offer ends:** <t:${Math.floor(Number(panel.expiresAt) / 1000)}:F> (<t:${Math.floor(Number(panel.expiresAt) / 1000)}:R>)\n\nThis ticket was opened from the limited-time discount panel. Staff will confirm availability and payment details.`
    : panel
    ? `**Script:** ${String(panel.script || 'Unknown').slice(0,100)}\n**Price:** ${String(panel.price || 'Not specified').slice(0,100)}\n\n**Payment instructions**\n${String(panel.payment || 'Staff will provide payment instructions.').slice(0,1000)}\n\n**Buyer rules**\n${String(panel.rules || 'Please follow staff instructions.').slice(0,1500)}\n\nPlease confirm your purchase with the staff member.`
    : `${supportIntro ? `${String(supportIntro).slice(0,500)}\n\n` : ''}Please describe your issue. A support member will respond when available.`;
  await channel.send({
    content: `${interaction.user} ${config.supportRoleId ? `<@&${config.supportRoleId}>` : ''}\n**Topic:** ${String(topic).slice(0,300)}`,
    embeds: [embed(isGiveawayClaim ? 'Giveaway Prize Claim Ticket' : panel?.type === 'discount' ? 'Discount Purchase Ticket' : panel ? 'Purchase Ticket' : 'Support Ticket', ticketDescription)],
    components: [row]
  });
  return silent ? { channelId: channel.id } : safeReply(interaction, `Your ticket has been created: ${channel}`);
}

client.on(Events.InteractionCreate, async interaction => {
  try {
    if (interaction.isAutocomplete()) {
      const focused = interaction.options.getFocused(true);
      if (focused.name === 'giveaway' && interaction.guildId) return giveaways.autocomplete(interaction);
      if (focused.name === 'command' && interaction.commandName === 'command-permission') {
        const grantable = commands.map(c => c.toJSON().name).filter(n => !['addadmin','removeadmin','addadmin-role','removeadmin-role','admin-list','command-permission','maintenance','setconfig'].includes(n));
        const typedCommand = String(focused.value || '').toLowerCase();
        return interaction.respond(grantable.filter(n => n.includes(typedCommand)).slice(0,25).map(n => ({name:`/${n}`,value:n}))).catch(() => {});
      }
      if (focused.name !== 'project' || !interaction.guildId) return interaction.respond([]).catch(() => {});
      const typed = String(focused.value || '').toLowerCase();
      const choices = Object.values(flowProjects(interaction.guildId))
        .filter(p => p.name.toLowerCase().includes(typed))
        .slice(0, 25).map(p => ({ name: `${p.name} (ID ${p.projectId})`.slice(0, 100), value: p.name.slice(0, 100) }));
      return interaction.respond(choices).catch(() => {});
    }
    if (interaction.isButton() && interaction.customId.startsWith('gw:')) return await giveaways.handleComponent(interaction);
    if (interaction.isButton() && interaction.customId.startsWith('invite:')) return await rewards.handleComponent(interaction);
    if ((interaction.isButton() || interaction.isModalSubmit()) && interaction.customId.startsWith('buyer:')) {
      return await buyer.handleComponent(interaction);
    }
    if (interaction.isButton()) {
      if (!guildOnly(interaction)) return safeReply(interaction, 'This button only works inside a server.');
      if (interaction.customId === 'nyx-ticket-close') return closeTicket(interaction);
      if (interaction.customId === 'nyx-ticket-help') {
        const guild = interaction.guild || (interaction.guildId ? await client.guilds.fetch(interaction.guildId).catch(() => null) : null);
        if (!guild) return safeReply(interaction, 'I cannot access this server.');
        return createTicketFor(interaction, guild, 'Help / HWID reset', false, null, 'Any problem? Or need help to reset hwid');
      }
      if (interaction.customId === 'nyx-ticket-open' || interaction.customId.startsWith('nyx-shop-open:') || interaction.customId.startsWith('nyx-discount-open:')) {
        const guild = interaction.guild || (interaction.guildId ? await client.guilds.fetch(interaction.guildId).catch(() => null) : null);
        if (!guild) return safeReply(interaction, 'I cannot access this server.');
        const isDiscount = interaction.customId.startsWith('nyx-discount-open:');
        const panelId = (interaction.customId.startsWith('nyx-shop-open:') || isDiscount) ? interaction.customId.split(':')[1] : null;
        const panel = panelId ? (isDiscount ? db.discountPanels?.[panelId] : db.ticketPanels?.[panelId]) : null;
        if (panelId && (!panel || panel.guildId !== interaction.guildId)) return safeReply(interaction, 'This sales panel is no longer available. Please contact staff.');
        if (isDiscount && (panel.status === 'expired' || Number(panel.expiresAt) <= Date.now())) { panel.status = 'expired'; save(); return safeReply(interaction, 'This discount has ended. Please contact staff for current pricing.'); }
        const topic = panel?.type === 'discount' ? `Discount purchase: ${panel.projectName} (${panel.discountPrice || 'special price'})` : panel ? `Purchase request: ${panel.script} (${panel.price})` : 'Opened from ticket panel';
        return createTicketFor(interaction, guild, topic, false, panel);
      }
      if (interaction.customId === 'nyx-ticket-claim') {
        const data = ticketData(interaction.channelId);
        if (!data) return safeReply(interaction, 'This is not a tracked ticket.');
        if (!isStaff(interaction)) return safeReply(interaction, 'Only support staff can claim tickets.');
        data.claimedBy = interaction.user.id; save();
        return safeReply(interaction, `Ticket claimed by ${interaction.user}.`, false);
      }
      return;
    }
    if (!interaction.isChatInputCommand()) return;
    const name = interaction.commandName;
    if (db.maintenance && !isBotAdmin(interaction.user.id, interaction) && !['help','ping'].includes(name)) {
      return safeReply(interaction, 'NYXARIS is currently in maintenance mode.');
    }
    const needPerm = commandPerms[name];
    const hasCommandGrant = Boolean(db.commandGrants?.[interaction.guildId]?.[interaction.user.id]?.includes(name));
    if (needPerm && !isBotAdmin(interaction.user.id, interaction) && !hasCommandGrant && !interaction.memberPermissions?.has(BigInt(needPerm))) {
      return safeReply(interaction, 'You do not have permission to use this command.');
    }
    const needsGuild = !['help','ping'].includes(name);
    const server = interaction.guild || (interaction.guildId
      ? await client.guilds.fetch(interaction.guildId).catch(() => null)
      : null);
    if (needsGuild && !interaction.guildId) {
      return safeReply(interaction, 'Use this command inside your Discord server.');
    }
    if (needsGuild && !server) {
      return safeReply(interaction, 'NYXARIS is not connected to this server. Invite the bot with the bot scope, then try again.');
    }

    switch (name) {
      case 'addadmin-role': {
        if (!isOwner(interaction.user.id)) return safeReply(interaction, 'Only the configured bot owner can add admin roles.');
        const role = interaction.options.getRole('role', true);
        db.adminRoles ||= {};
        const list = (db.adminRoles[interaction.guildId] ||= []);
        if (list.includes(role.id)) return safeReply(interaction, `${role} already has NYXARIS admin access.`);
        list.push(role.id); save();
        return safeReply(interaction, `Members with ${role} can now use all NYXARIS commands, including the buyer panel.`, false);
      }
      case 'removeadmin-role': {
        if (!isOwner(interaction.user.id)) return safeReply(interaction, 'Only the configured bot owner can remove admin roles.');
        const role = interaction.options.getRole('role', true);
        db.adminRoles ||= {};
        db.adminRoles[interaction.guildId] = (db.adminRoles[interaction.guildId] || []).filter(id => id !== role.id); save();
        return safeReply(interaction, `Removed NYXARIS admin access from ${role}.`, false);
      }
      case 'addadmin': {
        if (!isOwner(interaction.user.id)) return safeReply(interaction, 'Only the configured bot owner can add admins.');
        const user = interaction.options.getUser('user', true);
        if (isOwner(user.id)) return safeReply(interaction, 'The bot owner already has full access.');
        if (!Array.isArray(db.admins)) db.admins = [];
        if (db.admins.includes(user.id)) return safeReply(interaction, `${user.tag} is already a NYXARIS bot admin.`);
        db.admins.push(user.id); save();
        return safeReply(interaction, `Granted NYXARIS bot-admin access to ${user}.`, false);
      }
      case 'removeadmin': {
        if (!isOwner(interaction.user.id)) return safeReply(interaction, 'Only the configured bot owner can remove admins.');
        const user = interaction.options.getUser('user', true);
        db.admins = (db.admins || []).filter(id => id !== user.id); save();
        return safeReply(interaction, `Removed NYXARIS bot-admin access from ${user}.`, false);
      }
      case 'admin-list': {
        if (!isOwner(interaction.user.id)) return safeReply(interaction, 'Only the configured bot owner can view bot admins.');
        const list = (db.admins || []).map(id => `<@${id}>`).join('\n') || 'No additional admins.';
        const roleList = (db.adminRoles?.[interaction.guildId] || []).map(id => `<@&${id}>`).join('\n') || 'No admin roles.';
        return safeReply(interaction, `**NYXARIS Bot Admins**\n${list}\n\n**Admin Roles**\n${roleList}`, true);
      }
      case 'command-permission': {
        if (!isOwner(interaction.user.id)) return safeReply(interaction, 'Only the configured bot owner can manage individual command permissions.');
        const action = interaction.options.getString('action', true);
        const target = interaction.options.getUser('user', true);
        const commandName = interaction.options.getString('command');
        const grantable = commands.map(c => c.toJSON().name).filter(n => !['addadmin','removeadmin','addadmin-role','removeadmin-role','admin-list','command-permission','maintenance','setconfig'].includes(n));
        db.commandGrants ||= {};
        db.commandGrants[interaction.guildId] ||= {};
        db.commandGrants[interaction.guildId][target.id] ||= [];
        if (action === 'list') {
          const list = db.commandGrants[interaction.guildId][target.id];
          return safeReply(interaction, `**Command permissions for ${target}:** ${list.length ? list.map(n => `\`/${n}\``).join(', ') : 'None'}`, true);
        }
        if (!commandName || !grantable.includes(commandName)) return safeReply(interaction, 'Choose a supported command from the autocomplete list.');
        const list = db.commandGrants[interaction.guildId][target.id];
        if (action === 'grant') {
          if (!list.includes(commandName)) list.push(commandName);
          save();
          return safeReply(interaction, `Granted ${target} permission to use /${commandName}.`, false);
        }
        db.commandGrants[interaction.guildId][target.id] = list.filter(n => n !== commandName);
        save();
        return safeReply(interaction, `Removed ${target}'s permission to use /${commandName}.`, false);
      }
      case 'help':
        return safeReply(interaction, { embeds: [embed(`${BRAND} Command Center`,
          '**General:** `/ping` `/serverinfo` `/userinfo` `/avatar` `/poll` `/afk` `/back`\n' +
          '**Moderation:** `/ban` `/kick` `/timeout` `/untimeout` `/warn` `/warnings` `/clear`\n' +
          '**Tickets & sales:** `/ticket` `/ticket-panel` `/discount` `/ticket-access-role` `/ticket-close` `/ticket-claim`\n' +
          '**Giveaways:** `/giveaway start` `end` `reroll` `list` `/claim`\n' +
          '**Protection:** `/automod` (spam, links, invites, mentions, caps)\n' +
          '**Bot Admin:** `/addadmin` `/removeadmin` `/addadmin-role` `/removeadmin-role` `/admin-list` (owner only)\n' +
          '**Community:** `/announce` `/embed` `/balance` `/daily` `/leaderboard` `/invites` `/invite-leaderboard` `/freehub-panel`\n' +
          '**Roles:** `/role-add` `/role-remove` `/role-all` `/role-create` `/autorole-set` `/autorole-disable`\n' +
          '**Owner:** `/setconfig` `/maintenance`\n' +
          '**Buyer panel:** `/setup-script` `/script-panel` `/buyer-role-set` `/whitelist` `/unwhitelist` `/deletekey` `/blacklist` `/unblacklist` `/genkey` `/keydrop`')] }, true);
      case 'afk': {
        const reason = interaction.options.getString('reason') || 'AFK';
        db.afk ||= {};
        db.afk[interaction.guildId] ||= {};
        db.afk[interaction.guildId][interaction.user.id] = { reason: reason.slice(0, 300), since: Date.now() };
        save();
        return safeReply(interaction, `Your AFK status is now active. Reason: **${reason.slice(0, 300)}**`, false);
      }
      case 'back': {
        const current = db.afk?.[interaction.guildId]?.[interaction.user.id];
        if (!current) return safeReply(interaction, 'You are not currently marked as AFK.', true);
        delete db.afk[interaction.guildId][interaction.user.id];
        save();
        return safeReply(interaction, 'Your AFK status has been cleared. Welcome back!', false);
      }
      case 'ping':
        return safeReply(interaction, `Pong! WebSocket latency: ${client.ws.ping}ms`, false);
      case 'serverinfo': {
        const guild = server;
        const owner = await guild.fetchOwner().catch(()=>null);
        const channels = await guild.channels.fetch().catch(()=>null);
        return safeReply(interaction, { embeds: [embed(guild.name || 'Unknown Server',
          `**Server ID:** ${guild.id}\n**Owner:** ${owner ? `${owner.user.tag} (<@${owner.id}>)` : 'Unavailable'}\n**Members:** ${guild.memberCount ?? 'Unavailable'}\n**Channels:** ${channels?.size ?? 'Unavailable'}\n**Created:** <t:${Math.floor(guild.createdTimestamp/1000)}:D>`)] }, false);
      }
      case 'userinfo': {
        const user = interaction.options.getUser('user') || interaction.user;
        const member = await server.members.fetch(user.id).catch(()=>null);
        const roles = member ? member.roles.cache.filter(r=>r.id!==interaction.guildId).map(r=>r.toString()).join(', ') : 'Not a server member';
        return safeReply(interaction, { embeds: [embed(user.tag,
          `**ID:** ${user.id}\n**Account created:** <t:${Math.floor(user.createdTimestamp/1000)}:R>\n**Joined server:** ${member?.joinedTimestamp ? `<t:${Math.floor(member.joinedTimestamp/1000)}:R>` : 'Unknown'}\n**Roles:** ${roles || 'None'}`).setThumbnail(user.displayAvatarURL())] }, false);
      }
      case 'avatar': {
        const user = interaction.options.getUser('user') || interaction.user;
        return safeReply(interaction, { embeds: [embed(`${user.username}'s Avatar`, `[Open avatar](${user.displayAvatarURL({size:1024})})`).setImage(user.displayAvatarURL({size:1024}))] }, false);
      }
      case 'poll': {
        const question = interaction.options.getString('question', true);
        const msg = await interaction.reply({ content: `📊 **${question}**\nReact with your choice:`, fetchReply: true });
        await msg.react('👍'); await msg.react('👎'); return;
      }
      case 'ban':
      case 'kick':
      case 'timeout':
      case 'untimeout': {
        const user = interaction.options.getUser('user', true);
        if (user.id === interaction.user.id || user.id === client.user.id) return safeReply(interaction, 'You cannot moderate yourself or the bot.');
        const member = await server.members.fetch(user.id).catch(()=>null);
        if (!member) return safeReply(interaction, 'That user is not currently in this server.');
        const reason = interaction.options.getString('reason') || `Action by ${interaction.user.tag}`;
        if (name === 'ban') {
          if (!member.bannable) return safeReply(interaction, 'I cannot ban that member. Check my Ban Members permission and role hierarchy.');
          await member.ban({ reason });
        } else if (name === 'kick') {
          if (!member.kickable) return safeReply(interaction, 'I cannot kick that member. Check my Kick Members permission and role hierarchy.');
          await member.kick(reason);
        } else if (name === 'timeout') {
          if (!member.moderatable) return safeReply(interaction, 'I cannot timeout that member. Check my Moderate Members permission and role hierarchy.');
          const minutes = interaction.options.getInteger('minutes', true);
          await member.timeout(minutes * 60000, reason);
          await log(server, `${user.tag} timed out for ${minutes} minutes. Reason: ${reason}`);
          return safeReply(interaction, `${user.tag} timed out for ${minutes} minutes.`, false);
        } else {
          if (!member.moderatable) return safeReply(interaction, 'I cannot modify that member. Check role hierarchy.');
          await member.timeout(null, `Timeout removed by ${interaction.user.tag}`);
          return safeReply(interaction, `Timeout removed for ${user.tag}.`, false);
        }
        await log(server, `${user.tag} was ${name} by ${interaction.user.tag}. Reason: ${reason}`);
        return safeReply(interaction, `${user.tag} has been ${name}ed.`, false);
      }
      case 'warn': {
        const user = interaction.options.getUser('user', true), reason = interaction.options.getString('reason', true);
        db.warnings[user.id] ||= [];
        db.warnings[user.id].push({ guildId: interaction.guildId, reason, by: interaction.user.id, at: Date.now() });
        save(); await log(server, `${user.tag} warned by ${interaction.user.tag}: ${reason}`);
        return safeReply(interaction, `${user.tag} has been warned.`, false);
      }
      case 'warnings': {
        const user = interaction.options.getUser('user', true);
        const warnings = (db.warnings[user.id] || []).filter(w=>w.guildId===interaction.guildId);
        return safeReply(interaction, { embeds: [embed(`Warnings — ${user.tag}`,
          warnings.length ? warnings.slice(-15).map((w,n)=>`${n+1}. ${w.reason} — <@${w.by}> (<t:${Math.floor(w.at/1000)}:R>)`).join('\n') : 'No warnings found.')] }, true);
      }
      case 'clear': {
        const amount = interaction.options.getInteger('amount', true);
        const channel = interaction.channel;
        if (!channel?.bulkDelete) return safeReply(interaction, 'This channel does not support bulk deletion.');
        const deleted = await channel.bulkDelete(amount, true);
        return safeReply(interaction, `Deleted ${deleted.size} messages. Discord does not allow bulk deletion of messages older than 14 days.`, false);
      }
      case 'ticket': {
        return createTicketFor(interaction, server, interaction.options.getString('topic') || 'Not specified');
      }
      case 'discount': {
        if (!isFlowManager(interaction)) return safeReply(interaction, 'NYXARIS FlowAuth manager access required to publish discounts.');
        const projectName = interaction.options.getString('project', true).trim();
        const project = flowProjects(interaction.guildId)[flowKey(projectName)];
        if (!project) return safeReply(interaction, `Project **${projectName}** is not connected. Run /setup-script first.`);
        const channel = interaction.options.getChannel('channel', true);
        if (!channel?.isTextBased() || !channel.send) return safeReply(interaction, 'Choose a text channel.');
        const keyDuration = interaction.options.getString('key_duration', true);
        const originalPrice = interaction.options.getString('original_price', true).trim();
        const currency = interaction.options.getString('currency', true).trim();
        const discountPrice = interaction.options.getString('discount_price', true).trim();
        const expiresIn = interaction.options.getInteger('expires_in', true);
        const expiresUnit = interaction.options.getString('expires_unit', true);
        const expiresAt = Date.now() + expiresIn * (expiresUnit === 'days' ? 86400000 : 3600000);
        const panelId = crypto.randomBytes(6).toString('hex');
        const panel = { id: panelId, type: 'discount', guildId: interaction.guildId, projectName: project.name || projectName, projectId: project.projectId, keyDuration, originalPrice, currency, discountPrice, expiresAt, channelId: channel.id, status: 'active', createdBy: interaction.user.id, createdAt: Date.now() };
        db.discountPanels ||= {};
        db.discountPanels[panelId] = panel;
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`nyx-discount-open:${panelId}`).setLabel('Open Ticket').setEmoji('🎟️').setStyle(ButtonStyle.Success)
        );
        const message = await channel.send({ embeds: [discountPanelEmbed(panel)], components: [row] });
        panel.messageId = message.id;
        save();
        return safeReply(interaction, `Discount posted in ${channel}. It expires <t:${Math.floor(expiresAt / 1000)}:F> (<t:${Math.floor(expiresAt / 1000)}:R>).`);
      }
      case 'ticket-panel': {
        if (!isBotAdmin(interaction.user.id, interaction) && !interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageGuild)) {
          return safeReply(interaction, 'You need NYXARIS bot-admin access or Manage Server permission to post a script purchase panel.');
        }
        const channel = interaction.options.getChannel('channel', true);
        if (!channel.isTextBased() || !channel.send) return safeReply(interaction, 'Choose a text channel.');
        const script = interaction.options.getString('script', true);
        const price = interaction.options.getString('price', true);
        const payment = interaction.options.getString('payment', true);
        const rules = interaction.options.getString('rules', true);
        const role = interaction.options.getRole('ticket-role', true);
        const title = interaction.options.getString('title') || `${script} — Purchase`;
        const description = interaction.options.getString('description') || 'Interested in this script? Open a private purchase ticket below.';
        const panelId = crypto.randomBytes(5).toString('hex');
        db.ticketPanels ||= {};
        db.ticketPanels[panelId] = { guildId: interaction.guildId, script, price, payment, rules, accessRoleIds: [role.id], createdBy: interaction.user.id, createdAt: Date.now() };
        save();
        const panelEmbed = new EmbedBuilder()
          .setColor(0x7c3aed).setTitle(title)
          .setDescription(description)
          .addFields(
            { name: 'Script', value: script, inline: true },
            { name: 'Price', value: price, inline: true },
            { name: 'Payment', value: payment },
            { name: 'Buyer Rules', value: rules }
          ).setFooter({ text: 'NYXARIS • Open a ticket to purchase' });
        const row = new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`nyx-shop-open:${panelId}`).setLabel('Create Purchase Ticket').setEmoji('🛒').setStyle(ButtonStyle.Success),
          new ButtonBuilder().setCustomId('nyx-ticket-help').setLabel('Help').setEmoji('❓').setStyle(ButtonStyle.Secondary)
        );
        await channel.send({ embeds: [panelEmbed], components: [row] });
        return safeReply(interaction, `Sales panel for **${script}** posted in ${channel}. Tickets from this panel are visible to ${role}.`);
      }
      case 'ticket-access-role': {
        const data = ticketData(interaction.channelId);
        if (!data) return safeReply(interaction, 'Use this command inside a tracked ticket.');
        if (!isStaff(interaction)) return safeReply(interaction, 'Only ticket staff can change ticket access.');
        const role = interaction.options.getRole('role', true);
        data.accessRoleIds ||= [];
        const action = interaction.options.getString('action', true);
        if (action === 'add') {
          if (!data.accessRoleIds.includes(role.id)) data.accessRoleIds.push(role.id);
          await interaction.channel.permissionOverwrites.edit(role.id, {
            ViewChannel: true, SendMessages: true, ReadMessageHistory: true
          });
          save();
          return safeReply(interaction, `Added ${role} to this ticket's access list.`);
        }
        data.accessRoleIds = data.accessRoleIds.filter(id => id !== role.id);
        if (role.id !== config.supportRoleId) await interaction.channel.permissionOverwrites.delete(role.id).catch(()=>{});
        save();
        return safeReply(interaction, `Removed ${role} from this ticket's access list.`);
      }
      case 'ticket-close': return closeTicket(interaction);
      case 'ticket-claim': {
        const data = ticketData(interaction.channelId);
        if (!data) return safeReply(interaction, 'This is not a tracked ticket.');
        if (!isStaff(interaction)) return safeReply(interaction, 'Only support staff can claim tickets.');
        data.claimedBy = interaction.user.id; save();
        return safeReply(interaction, `Ticket claimed by ${interaction.user}.`, false);
      }
      case 'announce': {
        const channel = interaction.options.getChannel('channel', true);
        const text = interaction.options.getString('message', true);
        if (!channel.isTextBased() || !channel.send) return safeReply(interaction, 'Choose a text channel.');
        await channel.send({ embeds: [embed('Announcement', text)] });
        return safeReply(interaction, `Announcement sent to ${channel}.`);
      }
      case 'embed': {
        const channel = interaction.options.getChannel('channel', true);
        const title = interaction.options.getString('title', true), description = interaction.options.getString('description', true);
        if (!channel.isTextBased() || !channel.send) return safeReply(interaction, 'Choose a text channel.');
        await channel.send({ embeds: [embed(title, description)] });
        return safeReply(interaction, `Embed sent to ${channel}.`);
      }
      case 'balance': {
        const user = interaction.options.getUser('user') || interaction.user;
        return safeReply(interaction, `${user.username} has **${economy(user.id).balance} ${config.currencyName || 'Shards'}**.`, false);
      }
      case 'daily': {
        const data = economy(interaction.user.id), now = Date.now(), cooldown = 86400000;
        if (now - data.lastDaily < cooldown) return safeReply(interaction, `You can claim again <t:${Math.floor((data.lastDaily+cooldown)/1000)}:R>.`);
        const amount = Number(config.dailyReward || 250);
        data.balance += amount; data.lastDaily = now; save();
        return safeReply(interaction, `You received **${amount} ${config.currencyName || 'Shards'}**!`, false);
      }
      case 'leaderboard': {
        const top = Object.entries(db.economy).sort((a,b)=>(b[1].balance||0)-(a[1].balance||0)).slice(0,10);
        return safeReply(interaction, { embeds: [embed('Shards Leaderboard', top.length ? top.map(([id,d],n)=>`**${n+1}.** <@${id}> — ${d.balance || 0}`).join('\n') : 'No balances yet.')] }, false);
      }
      case 'invites':
      case 'invite-leaderboard':
      case 'automod':
        return await protection.handleCommand(interaction);
      case 'role-all': {
        if (!interaction.memberPermissions?.has(PermissionsBitField.Flags.ManageRoles) && !isBotAdmin(interaction.user.id, interaction))
          return safeReply(interaction, 'You need Manage Roles permission or NYXARIS bot-admin access.');
        const role = interaction.options.getRole('role', true);
        const includeBots = interaction.options.getBoolean('include_bots') || false;
        const botMember = await server.members.fetchMe().catch(() => server.members.me);
        const actor = await server.members.fetch(interaction.user.id).catch(() => null);
        if (!botMember?.permissions.has(PermissionsBitField.Flags.ManageRoles)) return safeReply(interaction, 'I need Manage Roles permission.');
        if (role.managed || role.id === interaction.guildId || role.position >= botMember.roles.highest.position)
          return safeReply(interaction, 'I cannot manage that role. Move my bot role above the target role.');
        if (actor && server.ownerId !== interaction.user.id && role.position >= actor.roles.highest.position && !isBotAdmin(interaction.user.id, interaction))
          return safeReply(interaction, 'You cannot assign a role that is equal to or higher than your highest role.');
        await interaction.deferReply({ ephemeral: true });
        let members;
        try { members = await server.members.fetch(); }
        catch (err) { return safeReply(interaction, `Could not fetch all members. Check that Server Members Intent is enabled in the Discord Developer Portal. Details: ${err.message}`); }
        const targets = [...members.values()].filter(m => !m.roles.cache.has(role.id) && (includeBots || !m.user.bot));
        let added = 0, failed = 0;
        for (const member of targets) {
          try { await member.roles.add(role, `Bulk role assignment by ${interaction.user.tag}`); added++; }
          catch (err) { failed++; console.error(`[Role-all] Failed for ${member.user.tag}:`, err.message); }
        }
        return safeReply(interaction, `**Role assignment finished**
Role: ${role}
Successfully added: **${added}**
Failed: **${failed}**
Already had role: **${members.size - targets.length}**
Bots included: **${includeBots ? 'Yes' : 'No'}**`, false);
      }
      case 'role-add':
      case 'role-remove': {
        const user = interaction.options.getUser('user', true), role = interaction.options.getRole('role', true);
        const member = await server.members.fetch(user.id).catch(()=>null);
        const botMember = server.members.me;
        if (!member) return safeReply(interaction, 'That user is not a member of this server.');
        if (!botMember?.permissions.has(PermissionsBitField.Flags.ManageRoles)) return safeReply(interaction, 'I need Manage Roles permission.');
        if (role.managed || role.id === interaction.guildId || role.position >= botMember.roles.highest.position) return safeReply(interaction, 'I cannot manage that role. Move my bot role above the target role.');
        if (name === 'role-add') await member.roles.add(role, `Role added by ${interaction.user.tag}`);
        else await member.roles.remove(role, `Role removed by ${interaction.user.tag}`);
        return safeReply(interaction, `${name === 'role-add' ? 'Added' : 'Removed'} ${role} ${name === 'role-add' ? 'to' : 'from'} ${user}.`, false);
      }
      case 'role-create': {
        const botMember = server.members.me;
        if (!botMember?.permissions.has(PermissionsBitField.Flags.ManageRoles)) return safeReply(interaction, 'I need Manage Roles permission.');
        const rawColor = (interaction.options.getString('color') || 'crimson').trim();
        const namedColors = {
          red: '#FF0000', crimson: '#DC143C', darkred: '#8B0000', maroon: '#800000',
          orange: '#FFA500', gold: '#FFD700', yellow: '#FFFF00', lime: '#00FF00',
          green: '#008000', darkgreen: '#006400', teal: '#008080', cyan: '#00FFFF',
          aqua: '#00FFFF', turquoise: '#40E0D0', blue: '#0000FF', navy: '#000080',
          royalblue: '#4169E1', skyblue: '#87CEEB', indigo: '#4B0082', purple: '#800080',
          violet: '#EE82EE', magenta: '#FF00FF', pink: '#FFC0CB', hotpink: '#FF69B4',
          black: '#000000', white: '#FFFFFF', gray: '#808080', grey: '#808080',
          silver: '#C0C0C0', slate: '#708090', brown: '#A52A2A', coral: '#FF7F50',
          salmon: '#FA8072', chocolate: '#D2691E', beige: '#F5F5DC', mint: '#98FF98'
        };
        const colorName = rawColor.toLowerCase().replace(/[\s_-]+/g, '');
        const hexColor = namedColors[colorName] || rawColor;
        if (!/^#?[0-9a-fA-F]{6}$/.test(hexColor)) {
          return safeReply(interaction, 'Unknown color. Try a name like red, blue, purple, crimson, gold, or use a hex value such as #A30F2D.');
        }
        const role = await server.roles.create({
          name: interaction.options.getString('name', true),
          color: parseInt(hexColor.replace('#',''),16),
          reason: `Created by ${interaction.user.tag}`
        });
        return safeReply(interaction, `Created role ${role}.`, false);
      }
      case 'autorole-set': {
        if (!isBotAdmin(interaction.user.id, interaction)) return safeReply(interaction, 'NYXARIS bot-admin access required.');
        const role = interaction.options.getRole('role', true);
        const botMember = server.members.me;
        if (!botMember?.permissions.has(PermissionsBitField.Flags.ManageRoles)) return safeReply(interaction, 'I need Manage Roles permission.');
        if (role.managed || role.position >= botMember.roles.highest.position) return safeReply(interaction, 'Move my bot role above the role you want it to assign.');
        config.autoRoleIds ||= {};
        config.autoRoleIds[server.id] = role.id;
        // Keep legacy config key in sync for older deployments, but new joins use the guild-specific map.
        config.autoRoleId = role.id;
        fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
        return safeReply(interaction, `Automatic join role for **${server.name}** set to ${role}. New members will receive it when they join. Make sure Server Members Intent is enabled in the Discord Developer Portal.`);
      }
      case 'autorole-disable': {
        if (!isBotAdmin(interaction.user.id, interaction)) return safeReply(interaction, 'NYXARIS bot-admin access required.');
        config.autoRoleIds ||= {};
        delete config.autoRoleIds[server.id];
        config.autoRoleId = '';
        fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
        return safeReply(interaction, `Automatic join role disabled for **${server.name}**.`);
      }
      case 'setconfig': {
        if (!isBotAdmin(interaction.user.id, interaction)) return safeReply(interaction, 'NYXARIS bot-admin access required.');
        const key = interaction.options.getString('setting', true);
        const value = interaction.options.getString('id', true);
        config[key] = value.toLowerCase() === 'none' ? '' : value;
        fs.writeFileSync(configPath, JSON.stringify(config, null, 2));
        return safeReply(interaction, `${key} updated.`);
      }
      case 'claim':
        return await giveaways.handleClaim(interaction);
      case 'giveaway':
        return await giveaways.handleCommand(interaction);
      case 'freehub-panel':
        return await rewards.handleCommand(interaction, server);
      case 'setup-script':
      case 'script-panel':
      case 'unwhitelist':
      case 'buyer-role-set':
      case 'whitelist-role':
      case 'unwhitelist-role':
      case 'deletekey':
      case 'blacklist':
      case 'unblacklist':
      case 'whitelist':
      case 'whitelist-logs':
      case 'hwid-logs':
      case 'genkey':
      case 'keydrop':
        return await buyer.handleCommand(interaction, server);
      case 'maintenance': {
        if (!isBotAdmin(interaction.user.id, interaction)) return safeReply(interaction, 'NYXARIS bot-admin access required.');
        db.maintenance = interaction.options.getBoolean('enabled', true); save();
        return safeReply(interaction, `Maintenance mode ${db.maintenance ? 'enabled' : 'disabled'}.`);
      }
      default:
        return safeReply(interaction, 'This command is not implemented.');
    }
  } catch (error) {
    console.error(`Command ${interaction.commandName || 'button'} failed:`, error);
    const message = error?.code === 50013
      ? 'Missing permissions. Check the bot permissions and role hierarchy.'
      : error?.code === 50001
      ? 'Missing access. Check that the bot can view the selected channel or server.'
      : `The command failed. Check the hosting console for the detailed error.${isBotAdmin(interaction.user?.id, interaction) ? `\nDetails: ${String(error?.message || error).slice(0, 300)}` : ''}`;
    return safeReply(interaction, message, true);
  }
});

client.on(Events.Error, error => console.error('Discord client error:', error));
process.on('unhandledRejection', error => console.error('Unhandled rejection:', error));
process.on('uncaughtException', error => console.error('Uncaught exception:', error));

const webhookServer = http.createServer(async (req, res) => {
  if (req.method !== 'POST' || req.url?.split('?')[0] !== '/flowauth/webhook') {
    res.writeHead(404, { 'Content-Type': 'text/plain' }); return res.end('Not found');
  }
  const configuredSecret = process.env.FLOWAUTH_WEBHOOK_SECRET;
  let suppliedSecret = '';
  try { suppliedSecret = new URL(req.url, 'http://localhost').searchParams.get('token') || ''; } catch {}
  const suppliedBytes = Buffer.from(suppliedSecret);
  const configuredBytes = Buffer.from(configuredSecret || '');
  if (!configuredSecret || suppliedBytes.length !== configuredBytes.length || !crypto.timingSafeEqual(suppliedBytes, configuredBytes)) {
    res.writeHead(401, { 'Content-Type': 'text/plain' }); return res.end('Unauthorized');
  }
  let body = '';
  req.on('data', chunk => {
    body += chunk;
    if (body.length > 1024 * 1024) { res.writeHead(413); res.end('Payload too large'); req.destroy(); }
  });
  req.on('end', async () => {
    try {
      const payload = JSON.parse(body || '{}');
      const result = await hwidTracker.handle(payload);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(result));
    } catch (error) {
      console.error('[HWID] Webhook processing failed:', error.message);
      res.writeHead(400, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ accepted: false, error: 'Invalid event payload' }));
    }
  });
});
webhookServer.listen(Number(process.env.PORT || 3000), '0.0.0.0', () => {
  console.log(`[HWID] FlowAuth webhook receiver listening on port ${process.env.PORT || 3000}.`);
});

(async () => {
  try {
    await registerCommands();
  } catch (error) {
    console.error('Slash command registration failed:', error);
  }
  try {
    await client.login(TOKEN);
  } catch (error) {
    console.error('Discord login failed:', error);
    process.exit(1);
  }
})();
