# NYXARIS Discord Bot v2.25.1

All-in-one Discord bot using Node.js 18.17+, Discord.js v14 and a local JSON database.

## Setup on Node.js hosting
1. Download and extract this ZIP.
2. Upload the **contents** of the extracted folder into your bot's app root.
3. Set startup file to `index.js`.
4. Set Node.js version to 18.17 or newer.
5. Install dependencies with `npm install`.
6. Add these environment variables in your hosting panel:
   - `DISCORD_TOKEN` = bot token
   - `CLIENT_ID` = application ID
   - `GUILD_ID` = server ID (recommended; registers commands instantly to that server)
   - `OWNER_ID` = your Discord user ID
7. In Discord Developer Portal > Bot, enable **Server Members Intent** and **Message Content Intent**.
8. Invite the bot using OAuth2 URL Generator with `bot` and `applications.commands` scopes.
9. Give it the permissions required for the features you use, then move its role above roles it needs to manage.
10. Start the app. Slash commands register automatically.

## Commands
General: `/help`, `/ping`, `/serverinfo`, `/userinfo`, `/avatar`, `/poll`
Moderation: `/ban`, `/kick`, `/timeout`, `/untimeout`, `/warn`, `/warnings`, `/clear`
Tickets & sales: `/ticket`, `/ticket-panel`, `/discount`, `/ticket-close`, `/ticket-claim`
Buyer portal: `/setup-script`, `/script-panel`, `/whitelist`, `/unwhitelist`, `/deletekey`, `/blacklist`, `/unblacklist`, `/genkey`
Community: `/announce`, `/embed`, `/balance`, `/daily`, `/leaderboard`, `/invites`
Buyer keys: managed through `/whitelist`, `/unwhitelist`, and the buyer panel workflows
Roles: `/role-add`, `/role-remove`, `/role-all`, `/role-create`, `/autorole-set`, `/autorole-disable`
Bot admins: `/addadmin`, `/removeadmin`, `/admin-list` (owner only); `/setconfig`, `/maintenance`

Prefix shortcuts: `!help`, `!ping`, `!avatar [@user]`.

## Configuration
Edit `config.json` or use `/setconfig`:
- Set `ownerId` or environment `OWNER_ID`.
- Set welcome/goodbye/log channel IDs and support/ticket roles as needed.
- `/autorole-set` configures the automatic role for new members (saved separately per server).
- `/role-all role` assigns a role to all current human members; set `include_bots` to true to include bots. Existing members can be processed with one command.

## Notes
- Use one running bot process with this JSON database; do not run multiple copies against the same data directory.
- Back up `data/database.json`.
- Invite counts are best-effort and require the bot to have **Manage Server** permission. Vanity URL joins cannot always be attributed to an inviter.
- Trial/lifetime keys are stored in the bot database and recorded on redemption. They do not automatically grant roles or external script access.
- No software can honestly guarantee zero bugs on every Discord server or hosting provider. This version includes defensive checks and clearer error messages; if a host-specific issue occurs, the console will show its cause.
\n\n## Bot admins\nOnly the configured `OWNER_ID` can use `/addadmin` and `/removeadmin`. Added admins can use owner-level NYXARIS management commands, but cannot appoint other admins.\n\n## Ticket panel\nUse `/ticket-panel` and select a text channel. The panel button creates private ticket channels. NYXARIS needs Manage Channels permission.\n\n## FlowAuth integration\nNYXARIS cannot control another Discord bot or access its private data just because both bots are in one server. An integration requires FlowAuth's documented API, OAuth flow, webhook, or supported role-verification integration. Do not share FlowAuth bot tokens with NYXARIS.\n

## FlowAuth integration (v2.4)

Set `FLOWAUTH_API_TOKEN` in the hosting environment using a token from FlowAuth Dashboard → API. Never post it in Discord or put it in a Roblox loader/client script.

FlowAuth commands:
- `/flow-access-role role:@Role` — owner only; this role plus the configured owner can manage FlowAuth.
- `/flow-project-add name project_id channel panel_url` — connect each project independently. `panel_url` must be the project's HTTPS buyer/reward page on `flowauth.net`.
- `/flow-projects` and `/flow-project-remove` — manage the server's connected project list.
- `/flow-panel project` — posts a dark, Luarmor-inspired Discord panel with a button to the configured official FlowAuth page in that project's channel.
- `/flow-whitelist user project days` — creates one premium FlowAuth key using the documented `POST /v1/projects/{id}/keys` endpoint, privately DMs the key, then posts the simple public message: `@user got whitelisted! You can access the panel in #project-channel`.

Important integration limits: FlowAuth's documented native Discord buyer panel is posted by FlowAuth's own `/setpanel` command. NYXARIS cannot execute another bot's slash command as that bot, so `/flow-panel` creates a NYXARIS-branded Discord panel that links to the official FlowAuth buyer/reward URL you configure. The REST API key creation endpoint creates a valid project key and records the Discord user in the operator note; it does not claim to bind the FlowAuth account to that Discord ID. For native account-linked whitelisting, use FlowAuth's official `/whitelist` command. The FlowAuth API token must have permission to create project keys.

Node.js 18.17+ required. Run `npm install`, set environment variables, then restart the bot. Run `npm run deploy` if your host does not auto-register commands.

## Buyer portal (v2.13)
1. `/setup-script project role loader` — connect the project and set the Buyer role and loader (`{key}` is replaced with the buyer's key).
2. `/script-panel project` — publishes the redesigned buyer portal in the project's channel.
3. Buttons: **Redeem Key**, **Get Script**, **Get Role**, **Reset HWID** (cooldown in `config.buyer.hwidCooldownHours`), **Get Stats**. All replies are private.
4. `/unwhitelist user project` — revokes the key, blocks script/role access and removes the Buyer role.

FlowAuth endpoints for key lookup, revoke and HWID reset are in `config.flowauthEndpoints` (`{project}` and `{key}` are placeholders). Only key creation is confirmed in FlowAuth's public docs; check your API docs and adjust the paths. Key lookup failures never grant access. Keys are stored in `data/database.json`, so keep it private.

Buyer panel key commands: `/whitelist user project [days]` (creates a key, assigns the Buyer role, DMs the key, announces in the current channel), `/genkey project [days] [count]` (unassigned keys for buyers to redeem) and `/unwhitelist user project`.
Set the loader with `/setup-script project loader_url:https://...`; Get Script then sends `script_key="KEY" loadstring(game:HttpGet("URL"))()`.

Admin access: `/addadmin user` and `/addadmin-role role` (owner only) give a user or role access to every command, including the buyer panel and moderation commands. Permission checks now run inside the bot, so all commands show for everyone but are denied without access.

## Invite tracker and server protection
- `/invites [user]` shows active, joined, left and fake (accounts under 3 days old) invites. `/invite-leaderboard` shows the top 10.
- `/automod view|toggle|action|spam|mentions|caps|timeout|own-invites|allow-domain|exempt` configures anti-spam, anti-link, anti-invite (Discord server links), mass mentions and caps. All modules start off unless enabled in `config.json`.
- Bot admins and members with Manage Messages or Administrator are always exempt. The bot needs Manage Messages, Moderate Members and Manage Server (to read invites).

## Invite rewards panel
`/freehub-panel project [invites=5] [days=3] [hub_name] [image_url] [channel]` posts the Freehub panel (Claim Key, Get Invite Link, Check My Invites, Leaderboard, Buy Script). Claim Key checks the member's active invites (alts under 3 days old and members who left don't count), creates a FlowAuth key for the project with the set duration, resets their invites, and can only be done once per member. `/invites` and `/invite-leaderboard` work for everyone.

## Delete key, blacklist and giveaways
- `/deletekey user [project]` deletes the user's key(s) on FlowAuth (tries `DELETE /v1/keys/{id}`, then the project path) and removes their Buyer role.
- `/blacklist user reason` deletes their keys, removes their Buyer roles and blocks them from the buyer panel, invite panel and giveaways, showing the reason. `/unblacklist user` lifts it. `/whitelist` refuses blacklisted users.
- `/giveaway start prize duration [winners] [required_invites] [channel]`, `end`, `reroll`, `list`. The invite requirement is checked only when winners are drawn (end or reroll): entrants who left, are blacklisted or have too few active invites are skipped.

`/giveaway start ... project:<project> key_days:<days>` makes the prize a key. Winners are told to run `/claim` (open to everyone). For key prizes the bot creates the key on FlowAuth and sends it, with the loader, by DM (or privately in the reply if their DMs are closed). Giveaways without a project just notify staff when the winner claims.

### Prize types and claim window
`/giveaway start ... prize_type:Key|Brainrot|Other`. Key (needs `project` and `key_days`): `/claim` creates the key and DMs it. Brainrot: `/claim` opens a support ticket for the winner. Other: staff are notified. Winners must `/claim` within 5 minutes (`config.giveaway.claimMinutes`), otherwise they are replaced by a newly drawn winner who gets 5 minutes too. The invite requirement is checked on every draw.


## Purchase panels and ticket access

After updating the bot, run `npm install` and redeploy slash commands with `npm run deploy`, then restart the bot.

- `/ticket-panel` posts a script sales embed with the script name, price, payment instructions, buyer rules, and a **Create Purchase Ticket** button.
- Choose `ticket-role` when posting each panel. Only that role (plus the configured support role, ticket staff role, bot admins, and the ticket creator) can view the resulting private purchase ticket.
- Inside a ticket, staff can use `/ticket-access-role action:Add role:@Role` or `action:Remove` to change which additional role can view that individual ticket.
- The old separate support `/ticket-panel` command has been removed. Use `/ticket` for a direct support ticket, or the Help button on a purchase panel to open a support ticket automatically.

Use clear payment instructions and buyer rules. Do not put private payment credentials or sensitive personal information in public panel text.


## AFK commands
- `/afk [reason]` marks you AFK in the current server. When someone mentions you, NYXARIS replies with your AFK reason.
- `/back` manually clears your AFK status.
- Your AFK status also clears automatically when you send any message in any channel in that server (not just the channel where you set it).
- AFK data is stored per server and survives bot restarts. Enable the **Message Content Intent** and **Guild Messages** intent for the bot.


## Blacklist / key revocation reliability (v2.8)
- `/blacklist user reason` now checks locally issued keys and scans connected FlowAuth projects for keys whose Discord ID is stored in a Discord-link field or operator note.
- For manually created FlowAuth keys, include the buyer's Discord ID in the key's operator note so the bot can match the key to the right member.
- A key is marked revoked locally only after the FlowAuth API call succeeds. Failed revocations stay pending and are retried when `/blacklist` or `/deletekey` is run again.
- A blacklist blocks the member from NYXARIS buyer/reward panels even if FlowAuth API revocation fails. This local block does not itself stop an already-issued external FlowAuth key from running. Check the command's pending/failed count and complete any failed revocation in FlowAuth.
- Keep `FLOWAUTH_API_TOKEN` private and ensure it has the required key-management/delete permission. The exact revoke endpoint is configurable under `config.json` → `flowauthEndpoints.keyRevoke`; use the route specified by your FlowAuth API documentation.


## Freehub panel (v2.9)
Use `/freehub-panel` to publish the Freehub invite-rewards panel. It includes Claim Key, Get Invite Link, Check My Invites, Leaderboard, and **Buy Script**. Buy Script opens a private purchase ticket using the latest `/ticket-panel` published in that server, including its configured ticket-access role. Publish a script sales panel first with `/ticket-panel`. The old `/invite-panel` command is replaced.

The legacy `/key-create`, `/key-list`, and `/key-redeem` commands have been removed from the registered slash commands. FlowAuth-backed buyer key management remains available through the buyer/whitelist workflows.


## Freehub Buy Script tickets (v2.10)
1. Publish a product first with `/ticket-panel`, including script name, price, payment instructions, buyer rules and ticket access role.
2. Publish `/freehub-panel` after the sales panel. The Freehub panel is linked to that exact sales panel.
3. When a member presses **Buy Script**, NYXARIS automatically creates a private purchase ticket for that member.
4. The new ticket immediately displays the selected script name, price, payment instructions and buyer rules, and includes Claim and Close controls.
5. If the member already has an open ticket, the bot links them to the existing ticket instead of creating duplicates.
6. If you change the product or its terms, publish a new `/ticket-panel` and then republish `/freehub-panel` so its Buy Script button uses the updated details.

The bot needs Manage Channels permission. The ticket is visible to its creator, the bot, the configured support role and the access role saved with that sales panel.


### v2.11 purchase ticket naming
Both the Freehub **Buy Script** button and the sales Ticket panel **Create Purchase Ticket** button use the same purchase-ticket creator. Purchase ticket channels are named `purchase-<script>-<username>` and include the configured script name, price, payment instructions, buyer rules, and ticket staff access. Regular support tickets keep the `ticket-<username>` naming.


## Help tickets and redesigned buyer portal (v2.13)

The purchase panel published by `/ticket-panel` includes a **Help** button. When clicked, NYXARIS automatically creates a private support ticket and posts `Any problem? Or need help to reset hwid` inside that ticket. The ticket also includes the standard support instructions and Claim/Close controls. If the member already has an open ticket, the bot links them to it instead of creating a duplicate.


## v2.14 updates
- Buyer access panel button labels refreshed; existing button IDs, categories, and handlers are unchanged.
- `/role-create` accepts common color names (for example `red`, `blue`, `purple`, `crimson`, `gold`) as well as six-digit hex colors.


## v2.15 — Keyless script portal

The buyer access panel now contains only **Open Script**. Any non-blacklisted member of the Discord server can use it; no key redemption or Buyer role is required. Configure the project with `/setup-script`, supplying either an HTTPS `loader_url` or a custom `loader` that does not contain `script_key` or `{key}`. Then publish `/script-panel`. The bot returns the loader privately to the clicking member. Existing purchase tickets and other ticket workflows are unchanged.


## Giveaway claim announcements (v2.17)
When a winner successfully uses `/claim`, NYXARIS posts a public claim announcement in the same channel where that giveaway was originally started. The announcement identifies the winner and prize; it never exposes a generated license key. Brainrot claims also include a link to the support ticket.

## Automatic ticket transcripts (v2.16)
Set `TICKET_TRANSCRIPT_WEBHOOK_URL` in the hosting environment or `.env` to a newly generated Discord webhook URL. Whenever a tracked ticket is closed, NYXARIS builds a chronological text transcript and posts it to that webhook with the server, channel, ticket creator and closer details. Message attachments are included as their original URLs. The transcript is also sent to the configured server log channel when one is set. The bot needs permission to read message history in ticket channels. Do not publish the webhook URL or commit it to source control; rotate it immediately if exposed.


## Giveaway minimum entries (v2.18)
Giveaways require at least two unique entrants before the winner draw can happen. If the end time is reached with fewer than two entries, the giveaway remains open and is extended by 10 minutes; the bot posts a notice in the original giveaway channel. Manual `/giveaway end` follows the same rule.


### Public key drop (`/keydrop`)

FlowAuth managers can select a connected project, lifetime/day/week/month/year duration, an optional amount (defaults to 1), and a text channel. NYXARIS creates one FlowAuth key, posts a 10-to-1 countdown in that channel, then publishes the key there. Month is treated as 30 days and year as 365 days. **The key is public and can be copied/redeemed by anyone who can view the channel.** The bot also records the issued key for its normal key-management tracking.


## Shared selected FlowAuth project (v2.20)

Selecting a project in `/keydrop` sets that project as the server's active FlowAuth project. `/setup-script` and `/script-panel` use the same active project when their optional `project` field is omitted. Supplying a project explicitly in either command switches the active project to that project. To connect a brand-new project, run `/setup-script` with its project name, `project_id`, and channel.

## Loader access modes (v2.21)

`/setup-script` now includes `mode: Key` or `mode: Keyless`. In **Key** mode, the published panel's **Get Script** button opens a private key-entry form. NYXARIS verifies the key against the selected FlowAuth project before returning the loader privately. If using `loader_url`, NYXARIS builds the loader with `script_key="KEY"` followed by the FlowAuth loader call. If using a custom `loader`, include `{key}` exactly where the key should be inserted. In **Keyless** mode, the panel uses **Open Script** and any non-blacklisted server member can receive the configured loader without entering a key. Run `/script-panel` again after changing modes to publish the matching panel. The mode is stored per project, while `/keydrop`, `/setup-script` and `/script-panel` continue to share the selected project.

After updating, run `npm run deploy` and restart the bot.


## v2.22 — Minimal Key-mode buyer panel
- Key mode now uses a compact buyer portal with Redeem Key, Get Script, Buyer Role, Reset HWID, and License Info actions.
- Redeem Key verifies/activates the key; Get Script privately returns the key-based loader afterward.
- Keyless mode panel and its one-button Open Script flow are unchanged from v2.21.


## v2.23 — Persistent project settings and role whitelist

- Project connections, active project selection, Key/Keyless setup, loader configuration, Buyer role, and role-whitelist settings are stored in `data/database.json`.
- The bot now keeps an automatic `data/database.json.bak` backup and attempts to restore it if the main database is missing or invalid.
- When `/setup-script` reconnects an existing project to a new FlowAuth project ID, its buyer-panel settings are migrated to the new ID.
- **Always keep the entire `data` folder when updating the bot.** Replace the application source files, but do not delete or overwrite `data/database.json` or `data/database.json.bak`. The backup cannot recover data if both files are deleted.
- If your host offers persistent storage outside the application directory, set `NYXARIS_DATA_DIR` to that persistent directory so database data survives app redeployments.

### Role whitelist (Key mode)

- `/whitelist-role` — choose a connected project and a Discord role. Members with that role bypass manual key redemption.
- On first use of the Key-mode panel, each eligible member receives their own individual lifetime FlowAuth key and gets the same Key-mode access as a user added with `/whitelist`.
- `/unwhitelist-role` — remove the role from the project's allowlist and revoke role-issued keys where FlowAuth confirms deletion. If FlowAuth rejects a deletion, the bot reports that key for manual revocation.
- Blacklisted users remain blocked even if they have an allowed role.
- Role whitelisting applies only to Key mode. The existing Keyless panel and its one-button access flow are unchanged.

Run `npm run deploy` after updating so Discord registers `/whitelist-role` and `/unwhitelist-role`, then restart the bot.


## Buyer role and automatic expiry (v2.24)

- Set the project's Buyer role with `/buyer-role-set role:<role> project:<project>`.
- `/whitelist` now assigns that role automatically after issuing the user's individual FlowAuth key.
- The bot checks linked licenses against FlowAuth at startup and every 2 minutes. Expired or inactive licenses lose panel access, and the configured Buyer role is removed when the user has no other active license for that project.
- Panel actions re-check the license before delivering the loader, resetting HWID, or showing license details. Temporary FlowAuth/network errors do not automatically revoke a license.
- Keep the existing `data/database.json` when updating.


## Limited-time discount panels (v2.25)

Use `/discount` to publish a project offer. Choose the connected FlowAuth project, key duration (Lifetime, Day, Week, Month, or Year), original price text, currency/item label, discount price text, expiry amount (hours or days), and destination channel. Price fields accept free-form text such as `100k`, `0.05`, `2`, `75k`, or `1`. The currency/item label also accepts custom text such as `IDR`, `Rp`, `LTC`, or `Brainrot`. The bot displays the exact original and discount prices as entered; it no longer calculates a percentage. The panel includes an **Open Ticket** button; the created ticket shows the project, key duration, original price, discount price, currency/item label, and expiry.

When the offer expires, the bot marks the panel as ended and disables its button. Any click after the expiry time is rejected, even if the expiry update has not yet reached the channel. Discount panels are saved in `data/database.json`; preserve the existing `data` folder when updating.


## v2.25.1 — Free-text discount pricing

- `/discount` now accepts free-text `original_price`, `currency`, and `discount_price` fields.
- Use custom currency/item labels such as `LTC` or `Brainrot`.
- The percentage option and automatic price calculation have been removed.
- Discount announcements and purchase tickets display the entered price text verbatim, alongside the offer expiry.
- Existing database data is preserved; keep the entire `data` folder when updating.

## v2.25.4 giveaway claim tickets
- `/claim` now automatically opens a private Giveaway Prize Claim Ticket for every non-key giveaway prize type (including Brainrot and Other/custom prizes).
- The ticket includes the prize name, prize type, winner mention, and staff delivery instructions.
- Key-type giveaways keep the existing FlowAuth key delivery flow.
- A non-key prize is only marked claimed after the ticket has been successfully created (or an existing ticket is found).

### Giveaway reroll limit (v2.25.5)
- Manual `/giveaway reroll` replaces the current winner list instead of appending new winners.
- Previous winners are recorded and excluded from future draws for that giveaway.
- Each giveaway allows a maximum of 3 reroll operations; the panel displays the count.
- Automatic replacement of winners who miss the claim deadline also counts toward the same 3-reroll limit.


## v2.25.6 giveaway automatic rerolls
- Automatic rerolls remove expired/non-claiming winners from the current winner list and permanently exclude them from future draws.
- Each automatic reroll round consumes one of the maximum three rerolls, including a round where no eligible replacement is available.
- New replacement winners receive a fresh claim deadline; the giveaway panel displays the shared reroll count.


## Individual command permissions (v2.25.8)
Only the configured bot owner can manage these grants. Use `/command-permission action:Grant user:@User command:<command>` to let one user run a selected regular command, including buyer/FlowAuth commands. Use `Remove` to revoke one command grant, or `List user permissions` to review that user's grants in this server. Grants are saved per server and user. They do not grant bot-admin status or bypass owner-only management commands. A grant for a FlowAuth command satisfies that command's FlowAuth-manager check only for the granted command. `/addadmin` remains the way to grant full bot-admin access.


## v2.26.0 updates
- `/command-permission` now supports all regular commands, including `/whitelist`, `/unwhitelist`, `/genkey`, `/setup-script`, and `/script-panel`. Owner/admin-management commands remain excluded. Buyer/FlowAuth commands honor a grant for that exact command.
- Anti-spam now detects repeated identical messages as well as rapid message bursts.
- Anti-link scans message text and embed URL/title/description fields, recognizes more URL patterns and common obfuscated dots, and supports a larger set of top-level domains.
- Added anti-raid join-burst detection. Configure with `/automod raid enabled:true joins:8 seconds:10 min_account_hours:24`. It times out newly created accounts joining during a detected burst (if the bot can moderate them).
- Use `/automod view` to inspect the current protection configuration. Existing server settings are migrated with safe defaults when the new anti-raid module is added.

Protection notes: enable the Message Content intent in the Discord Developer Portal and give the bot Manage Messages and Moderate Members permissions. Anti-raid relies on the Guild Members intent. Detection is best-effort and cannot guarantee prevention of every raid or bypass.


## Whitelist transcripts (v2.26.1)
- Run `/whitelist-logs channel:#private-audit` to configure the per-server transcript channel.
- Run `/whitelist-logs` without a channel to disable transcript posting.
- Each successful `/whitelist` posts an audit embed with the staff member, recipient, full issued key, project, issue time, lifetime/temporary duration, and expiry timestamp.
- Keep the transcript channel private and limit access to trusted staff because it contains full license keys.
- If transcript posting fails, the whitelist itself remains successful and the command reply reports the logging issue.

## v2.27 — FlowAuth HWID / device event tracking

- `/hwid-logs channel:#private-channel` sets the private channel for FlowAuth reset and execution events. Run `/hwid-logs` without a channel to disable it. Only the configured FlowAuth manager can change it.
- Add `PUBLIC_BASE_URL` (your hosting service's public HTTPS base URL, without a trailing slash) and a long random `FLOWAUTH_WEBHOOK_SECRET` to hosting environment variables. Restart the bot, then run `/hwid-logs` to display the receiver URL.
- In each FlowAuth project, set its **Logs webhook** to that URL. FlowAuth documents that this webhook sends successful runs, new keys, claims and resets. The bot accepts the webhook at `/flowauth/webhook` and verifies the shared secret.
- When FlowAuth includes a device/HWID field, NYXARIS stores only a SHA-256 fingerprint (not the raw identifier), compares it with the previous device, and logs a new-device event after a reset. When FlowAuth includes an executor/client field, it is shown in the log. Missing fields are displayed as “Not provided by FlowAuth”. IP addresses and raw webhook payloads are not stored.
- Keep the tracking channel private. Do not post the webhook URL or secret publicly. If the host does not expose the bot's `PORT` as a public HTTPS endpoint, FlowAuth cannot reach this receiver until the host's HTTP routing is configured.
- Field availability depends on the actual FlowAuth event payload. The bot does not infer executor names from HWIDs, and this feature cannot guarantee an executor name when FlowAuth omits it.
