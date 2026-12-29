require("dotenv").config();

const { REST, Routes } = require("discord.js");
const commands = require("./commands");

const { DISCORD_TOKEN, CLIENT_ID } = process.env;
if (!DISCORD_TOKEN || !CLIENT_ID) {
  throw new Error("DISCORD_TOKEN and CLIENT_ID must be set in the environment.");
}

const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);

(async () => {
  try {
    console.log(`Registering ${commands.length} global slash commands...`);
    await rest.put(Routes.applicationCommands(CLIENT_ID), {
      body: commands.map(command => command.data.toJSON())
    });
    console.log("Global slash commands registered. Discord may take some time to propagate them.");
  } catch (error) {
    console.error("Global command registration failed:", error);
    process.exitCode = 1;
  }
})();