
const {
  SlashCommandBuilder, PermissionFlagsBits, ChannelType
} = require('discord.js');

const commands = [];
const add = command => commands.push(command);

add(new SlashCommandBuilder().setName('help').setDescription('Show all NYXARIS commands'));
add(new SlashCommandBuilder().setName('ping').setDescription('Check bot latency'));
add(new SlashCommandBuilder().setName('afk').setDescription('Set your AFK status and reason')
  .addStringOption(o=>o.setName('reason').setDescription('Why you are AFK').setMaxLength(300)));
add(new SlashCommandBuilder().setName('back').setDescription('Manually clear your AFK status'));
add(new SlashCommandBuilder().setName('serverinfo').setDescription('Show server information'));
add(new SlashCommandBuilder().setName('userinfo').setDescription('Show user information').addUserOption(o=>o.setName('user').setDescription('User')));
add(new SlashCommandBuilder().setName('avatar').setDescription('Show a user avatar').addUserOption(o=>o.setName('user').setDescription('User')));
add(new SlashCommandBuilder().setName('poll').setDescription('Create a yes/no poll').addStringOption(o=>o.setName('question').setDescription('Question').setRequired(true).setMaxLength(250)));

add(new SlashCommandBuilder().setName('ban').setDescription('Ban a member').setDefaultMemberPermissions(PermissionFlagsBits.BanMembers)
  .addUserOption(o=>o.setName('user').setDescription('Member').setRequired(true))
  .addStringOption(o=>o.setName('reason').setDescription('Reason')));
add(new SlashCommandBuilder().setName('kick').setDescription('Kick a member').setDefaultMemberPermissions(PermissionFlagsBits.KickMembers)
  .addUserOption(o=>o.setName('user').setDescription('Member').setRequired(true))
  .addStringOption(o=>o.setName('reason').setDescription('Reason')));
add(new SlashCommandBuilder().setName('timeout').setDescription('Timeout a member').setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
  .addUserOption(o=>o.setName('user').setDescription('Member').setRequired(true))
  .addIntegerOption(o=>o.setName('minutes').setDescription('Duration (1-40320)').setRequired(true).setMinValue(1).setMaxValue(40320))
  .addStringOption(o=>o.setName('reason').setDescription('Reason')));
add(new SlashCommandBuilder().setName('untimeout').setDescription('Remove a member timeout').setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
  .addUserOption(o=>o.setName('user').setDescription('Member').setRequired(true)));
add(new SlashCommandBuilder().setName('warn').setDescription('Warn a member').setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
  .addUserOption(o=>o.setName('user').setDescription('Member').setRequired(true))
  .addStringOption(o=>o.setName('reason').setDescription('Reason').setRequired(true)));
add(new SlashCommandBuilder().setName('warnings').setDescription('View member warnings').setDefaultMemberPermissions(PermissionFlagsBits.ModerateMembers)
  .addUserOption(o=>o.setName('user').setDescription('Member').setRequired(true)));
add(new SlashCommandBuilder().setName('clear').setDescription('Delete 2-100 recent messages').setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addIntegerOption(o=>o.setName('amount').setDescription('Number of messages').setRequired(true).setMinValue(2).setMaxValue(100)));

add(new SlashCommandBuilder().setName('ticket').setDescription('Open a private support ticket')
  .addStringOption(o=>o.setName('topic').setDescription('What do you need help with?').setMaxLength(300)));

add(new SlashCommandBuilder().setName('addadmin').setDescription('Grant a user NYXARIS bot-admin access (owner only)')
  .addUserOption(o=>o.setName('user').setDescription('User to authorize').setRequired(true)));
add(new SlashCommandBuilder().setName('removeadmin').setDescription('Remove NYXARIS bot-admin access (owner only)')
  .addUserOption(o=>o.setName('user').setDescription('User to deauthorize').setRequired(true)));
add(new SlashCommandBuilder().setName('addadmin-role').setDescription('Give a role access to all NYXARIS commands (owner only)')
  .addRoleOption(o=>o.setName('role').setDescription('Role to authorize').setRequired(true)));
add(new SlashCommandBuilder().setName('removeadmin-role').setDescription('Remove a role\'s NYXARIS admin access (owner only)')
  .addRoleOption(o=>o.setName('role').setDescription('Role to deauthorize').setRequired(true)));
add(new SlashCommandBuilder().setName('admin-list').setDescription('List NYXARIS bot admins (owner only)'));
add(new SlashCommandBuilder().setName('command-permission').setDescription('Grant or remove a user permission for selected moderation commands (owner only)')
  .addStringOption(o=>o.setName('action').setDescription('Grant, remove, or list permissions').setRequired(true).addChoices({name:'Grant',value:'grant'},{name:'Remove',value:'remove'},{name:'List user permissions',value:'list'}))
  .addUserOption(o=>o.setName('user').setDescription('User receiving or losing access').setRequired(true))
  .addStringOption(o=>o.setName('command').setDescription('Command to grant or remove').setAutocomplete(true)));
add(new SlashCommandBuilder().setName('discount').setDescription('Publish a limited-time project key discount with a purchase ticket button')
  .addStringOption(o=>o.setName('project').setDescription('Connected FlowAuth project').setRequired(true).setAutocomplete(true))
  .addStringOption(o=>o.setName('key_duration').setDescription('License duration included in this offer').setRequired(true).addChoices(
    {name:'Lifetime',value:'lifetime'},{name:'Day',value:'day'},{name:'Week',value:'week'},{name:'Month',value:'month'},{name:'Year',value:'year'}))
  .addStringOption(o=>o.setName('original_price').setDescription('Original price as text, e.g. 100k, 2 LTC, 500 Brainrot').setRequired(true).setMaxLength(100))
  .addStringOption(o=>o.setName('currency').setDescription('Currency or item name, e.g. IDR, USD, Rp, LTC, Brainrot').setRequired(true).setMaxLength(30))
  .addStringOption(o=>o.setName('discount_price').setDescription('Discounted price as text, e.g. 75k, 1 LTC, 350 Brainrot').setRequired(true).setMaxLength(100))
  .addIntegerOption(o=>o.setName('expires_in').setDescription('How long the discount lasts').setRequired(true).setMinValue(1).setMaxValue(720))
  .addStringOption(o=>o.setName('expires_unit').setDescription('Expiry unit').setRequired(true).addChoices({name:'Hours',value:'hours'},{name:'Days',value:'days'}))
  .addChannelOption(o=>o.setName('channel').setDescription('Channel to publish the discount').addChannelTypes(ChannelType.GuildText).setRequired(true)));

add(new SlashCommandBuilder().setName('ticket-panel').setDescription('Publish a script purchase panel with pricing, payment and buyer rules')
  .addChannelOption(o=>o.setName('channel').setDescription('Channel where the sales panel will be posted').addChannelTypes(ChannelType.GuildText).setRequired(true))
  .addStringOption(o=>o.setName('script').setDescription('Script/product name').setRequired(true).setMaxLength(100))
  .addStringOption(o=>o.setName('price').setDescription('Price, e.g. $10 or Rp50.000').setRequired(true).setMaxLength(100))
  .addStringOption(o=>o.setName('payment').setDescription('Payment methods and instructions').setRequired(true).setMaxLength(1000))
  .addStringOption(o=>o.setName('rules').setDescription('Buyer rules').setRequired(true).setMaxLength(1500))
  .addRoleOption(o=>o.setName('ticket-role').setDescription('Role allowed to view tickets created from this panel').setRequired(true))
  .addStringOption(o=>o.setName('title').setDescription('Panel title').setMaxLength(256))
  .addStringOption(o=>o.setName('description').setDescription('Extra product description').setMaxLength(1000)));

add(new SlashCommandBuilder().setName('ticket-access-role').setDescription('Set or remove a role allowed to access this ticket')
  .addStringOption(o=>o.setName('action').setDescription('Add or remove role access').setRequired(true)
    .addChoices({name:'Add',value:'add'},{name:'Remove',value:'remove'}))
  .addRoleOption(o=>o.setName('role').setDescription('Role to add or remove').setRequired(true)));

add(new SlashCommandBuilder().setName('ticket-close').setDescription('Close the current ticket'));
add(new SlashCommandBuilder().setName('ticket-claim').setDescription('Claim the current ticket'));

add(new SlashCommandBuilder().setName('announce').setDescription('Send an announcement').setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addChannelOption(o=>o.setName('channel').setDescription('Destination').addChannelTypes(ChannelType.GuildText,ChannelType.GuildAnnouncement).setRequired(true))
  .addStringOption(o=>o.setName('message').setDescription('Announcement').setRequired(true).setMaxLength(1900)));
add(new SlashCommandBuilder().setName('embed').setDescription('Send a branded embed').setDefaultMemberPermissions(PermissionFlagsBits.ManageMessages)
  .addChannelOption(o=>o.setName('channel').setDescription('Destination').addChannelTypes(ChannelType.GuildText,ChannelType.GuildAnnouncement).setRequired(true))
  .addStringOption(o=>o.setName('title').setDescription('Title').setRequired(true).setMaxLength(256))
  .addStringOption(o=>o.setName('description').setDescription('Description').setRequired(true).setMaxLength(3500)));

add(new SlashCommandBuilder().setName('balance').setDescription('Check Shards balance').addUserOption(o=>o.setName('user').setDescription('User')));
add(new SlashCommandBuilder().setName('daily').setDescription('Claim daily Shards'));
add(new SlashCommandBuilder().setName('leaderboard').setDescription('Show the richest members'));
add(new SlashCommandBuilder().setName('invites').setDescription('Show tracked invite count').addUserOption(o=>o.setName('user').setDescription('User')));

add(new SlashCommandBuilder().setName('role-add').setDescription('Give a role to a member').setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
  .addUserOption(o=>o.setName('user').setDescription('Member').setRequired(true))
  .addRoleOption(o=>o.setName('role').setDescription('Role').setRequired(true)));
add(new SlashCommandBuilder().setName('role-remove').setDescription('Remove a role from a member').setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
  .addUserOption(o=>o.setName('user').setDescription('Member').setRequired(true))
  .addRoleOption(o=>o.setName('role').setDescription('Role').setRequired(true)));
add(new SlashCommandBuilder().setName('role-all').setDescription('Give a role to every current human member')
  .setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
  .addRoleOption(o=>o.setName('role').setDescription('Role to give to all members').setRequired(true))
  .addBooleanOption(o=>o.setName('include_bots').setDescription('Also give the role to bots (default: no)')));
add(new SlashCommandBuilder().setName('role-create').setDescription('Create a role').setDefaultMemberPermissions(PermissionFlagsBits.ManageRoles)
  .addStringOption(o=>o.setName('name').setDescription('Role name').setRequired(true).setMaxLength(100))
  .addStringOption(o=>o.setName('color').setDescription('Color name (red, blue, purple) or hex (#A30F2D)').setMaxLength(30)));
add(new SlashCommandBuilder().setName('autorole-set').setDescription('Set role automatically for new members (owner)')
  .addRoleOption(o=>o.setName('role').setDescription('Role to assign').setRequired(true)));
add(new SlashCommandBuilder().setName('autorole-disable').setDescription('Disable automatic role (owner)'));

add(new SlashCommandBuilder().setName('setconfig').setDescription('Set bot channel or role settings (owner)')
  .addStringOption(o=>o.setName('setting').setDescription('Setting').setRequired(true).addChoices(
    {name:'Welcome channel',value:'welcomeChannelId'},{name:'Goodbye channel',value:'goodbyeChannelId'},
    {name:'Log channel',value:'logChannelId'},{name:'Support role',value:'supportRoleId'},
    {name:'Ticket category',value:'ticketCategoryId'},{name:'Ticket staff role',value:'ticketStaffRoleId'}))
  .addStringOption(o=>o.setName('id').setDescription('Discord ID, or none to clear').setRequired(true)));
add(new SlashCommandBuilder().setName('maintenance').setDescription('Toggle maintenance mode (owner)')
  .addBooleanOption(o=>o.setName('enabled').setDescription('Enable maintenance').setRequired(true)));

add(new SlashCommandBuilder().setName('invite-leaderboard').setDescription('Show the top inviters'));
const modChoices = [
  { name: 'Anti-raid', value: 'raid' }, { name: 'Anti-spam', value: 'spam' }, { name: 'Anti-link', value: 'links' }, { name: 'Anti-invite (Discord servers)', value: 'invites' },
  { name: 'Mass mentions', value: 'mentions' }, { name: 'Excess caps', value: 'caps' }
];
add(new SlashCommandBuilder().setName('automod').setDescription('Configure server protection').setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand(s=>s.setName('view').setDescription('Show current protection settings'))
  .addSubcommand(s=>s.setName('toggle').setDescription('Turn a protection module on or off')
    .addStringOption(o=>o.setName('module').setDescription('Module').setRequired(true).addChoices(...modChoices))
    .addBooleanOption(o=>o.setName('enabled').setDescription('On or off').setRequired(true)))
  .addSubcommand(s=>s.setName('action').setDescription('Choose what happens when a module triggers')
    .addStringOption(o=>o.setName('module').setDescription('Module').setRequired(true).addChoices(...modChoices))
    .addStringOption(o=>o.setName('action').setDescription('Action').setRequired(true).addChoices({ name: 'Delete message', value: 'delete' }, { name: 'Delete and timeout', value: 'timeout' }, { name: 'Delete and kick', value: 'kick' })))
  .addSubcommand(s=>s.setName('raid').setDescription('Configure join-burst raid protection')
    .addBooleanOption(o=>o.setName('enabled').setDescription('Enable anti-raid').setRequired(true))
    .addIntegerOption(o=>o.setName('joins').setDescription('Join burst threshold').setMinValue(3).setMaxValue(50))
    .addIntegerOption(o=>o.setName('seconds').setDescription('Detection window in seconds').setMinValue(3).setMaxValue(60))
    .addIntegerOption(o=>o.setName('min_account_hours').setDescription('Flag accounts younger than this many hours').setMinValue(1).setMaxValue(8760)))
  .addSubcommand(s=>s.setName('spam').setDescription('Set the spam limit')
    .addIntegerOption(o=>o.setName('messages').setDescription('Messages allowed').setRequired(true).setMinValue(2).setMaxValue(30))
    .addIntegerOption(o=>o.setName('seconds').setDescription('Within how many seconds').setRequired(true).setMinValue(2).setMaxValue(60)))
  .addSubcommand(s=>s.setName('mentions').setDescription('Set the mention limit per message')
    .addIntegerOption(o=>o.setName('limit').setDescription('Mentions that trigger it').setRequired(true).setMinValue(2).setMaxValue(50)))
  .addSubcommand(s=>s.setName('caps').setDescription('Set the caps limit')
    .addIntegerOption(o=>o.setName('percent').setDescription('Percent of capital letters').setRequired(true).setMinValue(50).setMaxValue(100))
    .addIntegerOption(o=>o.setName('min_length').setDescription('Minimum message length').setRequired(true).setMinValue(5).setMaxValue(200)))
  .addSubcommand(s=>s.setName('timeout').setDescription('Set how long automod timeouts last')
    .addIntegerOption(o=>o.setName('minutes').setDescription('Minutes').setRequired(true).setMinValue(1).setMaxValue(40320)))
  .addSubcommand(s=>s.setName('own-invites').setDescription('Allow invites to this server while anti-invite is on')
    .addBooleanOption(o=>o.setName('allow').setDescription('Allow or block').setRequired(true)))
  .addSubcommand(s=>s.setName('allow-domain').setDescription('Allow or remove a domain for anti-link')
    .addStringOption(o=>o.setName('domain').setDescription('For example youtube.com').setRequired(true).setMaxLength(100))
    .addBooleanOption(o=>o.setName('remove').setDescription('Remove it instead')))
  .addSubcommand(s=>s.setName('exempt').setDescription('Exempt a role or channel from protection')
    .addRoleOption(o=>o.setName('role').setDescription('Role'))
    .addChannelOption(o=>o.setName('channel').setDescription('Channel or category'))
    .addBooleanOption(o=>o.setName('remove').setDescription('Remove the exemption instead'))));

add(new SlashCommandBuilder().setName('freehub-panel').setDescription('Publish the Freehub panel with invite rewards and script purchase')
  .addStringOption(o=>o.setName('project').setDescription('Project the free key is made for').setRequired(true).setAutocomplete(true))
  .addIntegerOption(o=>o.setName('invites').setDescription('Invites needed (default 5)').setMinValue(1).setMaxValue(1000))
  .addIntegerOption(o=>o.setName('days').setDescription('Key duration in days (default 3)').setMinValue(1).setMaxValue(365))
  .addStringOption(o=>o.setName('hub_name').setDescription('Name shown on the panel, e.g. Nyxaris Hub').setMaxLength(80))
  .addStringOption(o=>o.setName('image_url').setDescription('Banner image link (https)').setMaxLength(500))
  .addChannelOption(o=>o.setName('channel').setDescription('Where to post it (default: this channel)').addChannelTypes(ChannelType.GuildText)));

add(new SlashCommandBuilder().setName('deletekey').setDescription('Delete a user\'s key(s) and remove their Buyer role')
  .addUserOption(o=>o.setName('user').setDescription('User whose key to delete').setRequired(true))
  .addStringOption(o=>o.setName('project').setDescription('Only this project (default: all)').setAutocomplete(true)));
add(new SlashCommandBuilder().setName('blacklist').setDescription('Delete a user\'s keys and roles and block them from the panels')
  .addUserOption(o=>o.setName('user').setDescription('User to blacklist').setRequired(true))
  .addStringOption(o=>o.setName('reason').setDescription('Reason shown to the user').setRequired(true).setMaxLength(300)));
add(new SlashCommandBuilder().setName('unblacklist').setDescription('Let a blacklisted user use the panels again')
  .addUserOption(o=>o.setName('user').setDescription('User to unblacklist').setRequired(true)));

add(new SlashCommandBuilder().setName('giveaway').setDescription('Run giveaways with an optional invite requirement').setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
  .addSubcommand(c=>c.setName('start').setDescription('Start a giveaway')
    .addStringOption(o=>o.setName('prize').setDescription('What is being given away').setRequired(true).setMaxLength(200))
    .addStringOption(o=>o.setName('duration').setDescription('For example 30m, 2h, 1d12h').setRequired(true).setMaxLength(30))
    .addIntegerOption(o=>o.setName('winners').setDescription('Number of winners (default 1)').setMinValue(1).setMaxValue(20))
    .addIntegerOption(o=>o.setName('required_invites').setDescription('Optional: invites a winner needs, checked when it ends').setMinValue(1).setMaxValue(1000))
    .addStringOption(o=>o.setName('prize_type').setDescription('Key (auto-made on claim), Brainrot (opens a ticket) or Other').addChoices({ name: 'Key', value: 'key' }, { name: 'Brainrot', value: 'brainrot' }, { name: 'Other (staff hand it out)', value: 'other' }))
    .addStringOption(o=>o.setName('project').setDescription('Project for a Key prize').setAutocomplete(true))
    .addIntegerOption(o=>o.setName('key_days').setDescription('Key duration in days (for a Key prize)').setMinValue(1).setMaxValue(3650))
    .addChannelOption(o=>o.setName('channel').setDescription('Where to post it (default: this channel)').addChannelTypes(ChannelType.GuildText)))
  .addSubcommand(c=>c.setName('end').setDescription('End a giveaway now and pick the winners')
    .addStringOption(o=>o.setName('giveaway').setDescription('Giveaway').setRequired(true).setAutocomplete(true)))
  .addSubcommand(c=>c.setName('reroll').setDescription('Pick new winners for an ended giveaway')
    .addStringOption(o=>o.setName('giveaway').setDescription('Giveaway').setRequired(true).setAutocomplete(true))
    .addIntegerOption(o=>o.setName('winners').setDescription('How many new winners (default 1)').setMinValue(1).setMaxValue(20)))
  .addSubcommand(c=>c.setName('list').setDescription('Show running giveaways')));

add(new SlashCommandBuilder().setName('claim').setDescription('Claim your giveaway prize'));

// Script setup supports either key-gated or keyless loader delivery.
add(new SlashCommandBuilder().setName('setup-script').setDescription('Connect a project and choose Key or Keyless loader access')
  .addStringOption(o=>o.setName('project').setDescription('Project name (omit to use the selected project)').setAutocomplete(true))
  .addIntegerOption(o=>o.setName('project_id').setDescription('Project ID (only needed the first time)').setMinValue(1))
  .addChannelOption(o=>o.setName('channel').setDescription('Panel and announcement channel (first time)').addChannelTypes(ChannelType.GuildText))
  .addStringOption(o=>o.setName('mode').setDescription('Loader access mode').addChoices({name:'Key',value:'key'},{name:'Keyless',value:'keyless'}))
  .addStringOption(o=>o.setName('loader_url').setDescription('HTTPS FlowAuth loader URL').setMaxLength(300))
  .addStringOption(o=>o.setName('loader').setDescription('Custom loader; in Key mode include {key} where the key belongs').setMaxLength(1500)));
add(new SlashCommandBuilder().setName('script-panel').setDescription('Publish the configured script panel')
  .addStringOption(o=>o.setName('project').setDescription('Project name (omit to use the selected project)').setAutocomplete(true)));
add(new SlashCommandBuilder().setName('buyer-role-set').setDescription('Set the role automatically given to whitelisted buyers')
  .addRoleOption(o=>o.setName('role').setDescription('Buyer role to assign').setRequired(true))
  .addStringOption(o=>o.setName('project').setDescription('Connected project name').setRequired(true).setAutocomplete(true)));
add(new SlashCommandBuilder().setName('unwhitelist').setDescription('Revoke a buyer\'s access and remove the Buyer role')
  .addUserOption(o=>o.setName('user').setDescription('User to unwhitelist').setRequired(true))
  .addStringOption(o=>o.setName('project').setDescription('Connected project name').setRequired(true).setAutocomplete(true)));
add(new SlashCommandBuilder().setName('whitelist-role').setDescription('Give every member of a role automatic Key-mode access')
  .addRoleOption(o=>o.setName('role').setDescription('Role that should receive access').setRequired(true))
  .addStringOption(o=>o.setName('project').setDescription('Connected project name').setRequired(true).setAutocomplete(true)));
add(new SlashCommandBuilder().setName('unwhitelist-role').setDescription('Remove a role from Key-mode access and revoke its issued keys')
  .addRoleOption(o=>o.setName('role').setDescription('Role to remove').setRequired(true))
  .addStringOption(o=>o.setName('project').setDescription('Connected project name').setRequired(true).setAutocomplete(true)));
add(new SlashCommandBuilder().setName('whitelist-logs').setDescription('Set the private channel for whitelist transcripts')
  .addChannelOption(o=>o.setName('channel').setDescription('Transcript channel; omit to disable').addChannelTypes(ChannelType.GuildText)));
add(new SlashCommandBuilder().setName('hwid-logs').setDescription('Set the private channel for FlowAuth device and executor tracking')
  .addChannelOption(o=>o.setName('channel').setDescription('Tracking channel; omit to disable').addChannelTypes(ChannelType.GuildText)));
add(new SlashCommandBuilder().setName('whitelist').setDescription('Whitelist a user: create a key, give the Buyer role and announce it')
  .addUserOption(o=>o.setName('user').setDescription('User to whitelist').setRequired(true))
  .addStringOption(o=>o.setName('project').setDescription('Connected project name').setRequired(true).setAutocomplete(true))
  .addIntegerOption(o=>o.setName('days').setDescription('Duration in days; omit for lifetime').setMinValue(1).setMaxValue(3650)));
add(new SlashCommandBuilder().setName('genkey').setDescription('Generate unassigned keys for a project')
  .addStringOption(o=>o.setName('project').setDescription('Connected project name').setRequired(true).setAutocomplete(true))
  .addIntegerOption(o=>o.setName('days').setDescription('Duration in days; omit for lifetime').setMinValue(1).setMaxValue(3650))
  .addIntegerOption(o=>o.setName('count').setDescription('How many keys (1-10)').setMinValue(1).setMaxValue(10)));
add(new SlashCommandBuilder().setName('keydrop').setDescription('Create a public key drop with a 10-second countdown')
  .addStringOption(o=>o.setName('project').setDescription('Connected FlowAuth project').setRequired(true).setAutocomplete(true))
  .addStringOption(o=>o.setName('duration').setDescription('Key lifetime').setRequired(true).addChoices(
    { name: 'Lifetime', value: 'lifetime' }, { name: 'Day', value: 'day' }, { name: 'Week', value: 'week' },
    { name: 'Month', value: 'month' }, { name: 'Year', value: 'year' }))
  .addChannelOption(o=>o.setName('channel').setDescription('Channel where countdown and key will be posted').setRequired(true).addChannelTypes(ChannelType.GuildText))
  .addIntegerOption(o=>o.setName('amount').setDescription('Number of days/weeks/months/years (default 1)').setMinValue(1).setMaxValue(3650)));

// Discord-level permission gates are moved into the bot so admin users/roles can use every command.
const commandPerms = {};
for (const c of commands) {
  const j = c.toJSON();
  if (j.default_member_permissions) { commandPerms[j.name] = j.default_member_permissions; c.setDefaultMemberPermissions(null); }
}

module.exports = { commands, commandPerms };
