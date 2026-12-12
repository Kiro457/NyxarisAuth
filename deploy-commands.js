require('dotenv').config();
const { REST, Routes } = require('discord.js');
const { commands } = require('./src/commands');
const { DISCORD_TOKEN, CLIENT_ID, GUILD_ID } = process.env;
if (!DISCORD_TOKEN || !CLIENT_ID) {
  console.error('Set DISCORD_TOKEN and CLIENT_ID first.');
  process.exit(1);
}
const rest = new REST({ version: '10' }).setToken(DISCORD_TOKEN);
(async () => {
  try {
    const body = commands.map(command => command.toJSON());
    const route = GUILD_ID
      ? Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID)
      : Routes.applicationCommands(CLIENT_ID);
    await rest.put(route, { body });
    console.log(`Successfully registered ${body.length} NYXARIS commands.`);
  } catch (error) {
    console.error('Command deployment failed:', error);
    process.exit(1);
  }
})();
