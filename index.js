require("dotenv").config();

const { Client, GatewayIntentBits, Collection } = require("discord.js");
const commands = require("./commands");

if (!process.env.DISCORD_TOKEN) {
  throw new Error("DISCORD_TOKEN is missing. Add it to the Altare environment variables.");
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds]
});

client.commands = new Collection(commands.map(command => [command.data.name, command]));

client.once("ready", () => {
  console.log(`Opal online as ${client.user.tag}`);
  console.log(`Loaded ${client.commands.size} slash commands across ${client.guilds.cache.size} cached servers.`);
  client.user.setActivity("/help | Opal Administration");
});

client.on("interactionCreate", async interaction => {
  if (!interaction.isChatInputCommand()) return;

  const command = client.commands.get(interaction.commandName);
  if (!command) {
    return interaction.reply({ content: "That command is not available.", ephemeral: true });
  }

  try {
    await command.execute(interaction, client);
  } catch (error) {
    console.error(`[${interaction.commandName}]`, error);
    const response = { content: "Opal encountered an error while running that command.", ephemeral: true };
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp(response).catch(() => {});
    } else {
      await interaction.reply(response).catch(() => {});
    }
  }
});

client.on("error", error => console.error("[Discord client]", error));

client.login(process.env.DISCORD_TOKEN).catch(error => {
  console.error("Discord login failed:", error);
  process.exit(1);
});