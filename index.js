require("dotenv").config();

const {
  Client,
  GatewayIntentBits,
  Collection,
  REST,
  Routes
} = require("discord.js");

const commands = require("./commands");
const attachDashboard = require("./dashboard-api");\nconst { runPrefixCommand } = require("./prefix-commands");

const { DISCORD_TOKEN, CLIENT_ID } = process.env;

if (!DISCORD_TOKEN) {
  throw new Error("DISCORD_TOKEN is missing. Add it to the Altare environment variables.");
}

if (!CLIENT_ID) {
  throw new Error("CLIENT_ID is missing. Add your Discord application's Application ID to the Altare environment variables.");
}

if (!Array.isArray(commands)) {
  throw new TypeError("./commands must export an array of slash command modules.");
}

const commandNames = commands.map(command => command?.data?.name);
const invalidCommands = commands.filter(command =>
  !command?.data?.toJSON || typeof command.execute !== "function"
);

if (invalidCommands.length > 0) {
  throw new Error(
    "One or more command modules are invalid. Each command must export data.toJSON() and execute()."
  );
}

if (new Set(commandNames).size !== commandNames.length) {
  throw new Error("Duplicate slash command names were found in ./commands.");
}

async function start() {
  // Register the commands globally before connecting the bot.
  // Discord may take some time to display global commands in every client.
  const rest = new REST({ version: "10" }).setToken(DISCORD_TOKEN);

  console.log(`Registering ${commands.length} global slash commands...`);

  const registered = await rest.put(
    Routes.applicationCommands(CLIENT_ID),
    { body: commands.map(command => command.data.toJSON()) }
  );

  console.log(`Successfully registered ${registered.length} global slash commands.`);
  console.log(
    `/help registration: ${registered.some(command => command.name === "help") ? "found" : "NOT FOUND"}`
  );

  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent]
  });

  client.commands = new Collection(
    commands.map(command => [command.data.name, command])
  );

  client.once("ready", () => {
    console.log(`Opal online as ${client.user.tag}`);
    console.log(
      `Loaded ${client.commands.size} slash commands across ${client.guilds.cache.size} cached servers.`
    );
    client.user.setActivity("/help | Opal Administration");
  });

  client.on("interactionCreate", async interaction => {
    if (!interaction.isChatInputCommand()) return;

    const command = client.commands.get(interaction.commandName);

    if (!command) {
      return interaction.reply({
        content: "That command is not available.",
        ephemeral: true
      });
    }

    try {
      await command.execute(interaction, client);
    } catch (error) {
      console.error(`[${interaction.commandName}]`, error);

      const response = {
        content: "Opal encountered an error while running that command.",
        ephemeral: true
      };

      if (interaction.deferred || interaction.replied) {
        await interaction.followUp(response).catch(() => {});
      } else {
        await interaction.reply(response).catch(() => {});
      }
    }
  });

  client.on("messageCreate", message => {\n    runPrefixCommand(message, client).catch(error => {\n      console.error("[Prefix command handler]", error);\n    });\n  });\n\n  client.on("error", error => {
    console.error("[Discord client]", error);
  });

  attachDashboard(client);
  await client.login(DISCORD_TOKEN);
}

start().catch(error => {
  console.error("[Opal startup]", error);
  process.exit(1);
});
