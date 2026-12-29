require("dotenv").config();

const { REST, Routes } = require("discord.js");
const commands = require("./commands");

const { DISCORD_TOKEN, CLIENT_ID } = process.env;
if (!DISCORD_TOKEN || !CLIENT_ID) {
  throw new Error("DISCORD_TOKEN and CLIENT_ID must be set in Altare environment variables.");
}

const names = commands.map(command => command.data.name);
const duplicates = names.filter((name, index) => names.indexOf(name) !== index);
if (duplicates.length) {
  throw new Error(`Duplicate slash command names: ${[...new Set(duplicates)].join(", ")}`);
}
if (!names.includes("help")) {
  throw new Error("The /help command was not loaded. Check commands/index.js and commands/extra.js.");
}

const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);

(async () => {
  try {
    console.log(`Registering ${commands.length} GLOBAL slash commands for application ${CLIENT_ID}...`);
    console.log("Loaded command names:", names.join(", "));

    const registered = await rest.put(Routes.applicationCommands(CLIENT_ID), {
      body: commands.map(command => command.data.toJSON())
    });

    const registeredNames = registered.map(command => command.name);
    console.log(`Discord accepted ${registeredNames.length} global commands.`);
    console.log(`/help registered: ${registeredNames.includes("help") ? "YES" : "NO"}`);

    if (!registeredNames.includes("help")) {
      throw new Error("Discord response did not contain /help.");
    }

    console.log("Global command deployment completed. Global command propagation can take some time.");
  } catch (error) {
    console.error("Global command registration failed:", error);
    process.exitCode = 1;
  }
})();