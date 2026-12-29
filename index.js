require("dotenv").config();

const fs = require("node:fs");
const path = require("node:path");
const settingsPath = path.join(__dirname, "database", "server-settings.json");
function getServerSettings(guildId) {
  try { return JSON.parse(fs.readFileSync(settingsPath, "utf8"))[guildId] || {}; }
  catch { return {}; }
}
function isCommandDisabled(guildId, commandName) {
  return getServerSettings(guildId).disabledCommands?.includes(commandName) || false;
}

const {
  Client,
  GatewayIntentBits,
  Collection,
  REST,
  Routes,
  MessageFlags
} = require("discord.js");

const commands = require("./commands");
const attachDashboard = require("./dashboard-api");
const { runPrefixCommand } = require("./prefix-commands");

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
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent]
  });

  client.commands = new Collection(
    commands.map(command => [command.data.name, command])
  );

  client.once("clientReady", () => {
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
        flags: MessageFlags.Ephemeral
      });
    }

    if (isCommandDisabled(interaction.guildId, interaction.commandName) && !interaction.memberPermissions?.has("Administrator")) {
      return interaction.reply({ content: "That command is disabled in this server.", flags: MessageFlags.Ephemeral });
    }

    try {
      await command.execute(interaction, client);
    } catch (error) {
      console.error(`[${interaction.commandName}]`, error);

      let errorMessage = "Opal encountered an error while running that command.";
      if (error?.code === 50013 || error?.rawError?.code === 50013) {
        errorMessage = "Opal is missing a required server or channel permission for this action. Give Opal the permission named in this command (for channel changes, Manage Channels), then try again. Your own permissions do not grant permissions to the bot.";
      } else if (error?.code === 50001 || error?.rawError?.code === 50001) {
        errorMessage = "Opal cannot access that server resource. Check its channel access and role permissions.";
      } else if (error?.code === 50035 || error?.rawError?.code === 50035) {
        errorMessage = "Discord rejected one of the values supplied to this command. Check the options and try again.";
      }
      const response = {
        content: errorMessage,
        flags: MessageFlags.Ephemeral
      };

      if (interaction.deferred || interaction.replied) {
        await interaction.followUp(response).catch(() => {});
      } else {
        await interaction.reply(response).catch(() => {});
      }
    }
  });

  client.on("messageCreate", message => {
    runPrefixCommand(message, client).catch(error => {
      console.error("[Prefix command handler]", error);
    });
  });

  client.on("guildMemberAdd", async member => {
    const settings = getServerSettings(member.guild.id);
    if (settings.autoRoleId) {
      const role = await member.guild.roles.fetch(settings.autoRoleId).catch(() => null);
      if (role && role.editable) await member.roles.add(role).catch(error => console.error("[Auto-role]", error));
    }
    if (settings.welcome?.enabled && settings.welcome.channelId) {
      const channel = await member.guild.channels.fetch(settings.welcome.channelId).catch(() => null);
      if (channel?.isTextBased()) {
        const message = (settings.welcome.message || "Welcome {user} to {server}!")
          .replaceAll("{user}", "<@" + member.id + ">")
          .replaceAll("{server}", member.guild.name);
        await channel.send({ content: message }).catch(error => console.error("[Welcome message]", error));
      }
    }
    if (settings.modLogChannelId) {
      const logChannel = await member.guild.channels.fetch(settings.modLogChannelId).catch(() => null);
      if (logChannel?.isTextBased()) await logChannel.send({ content: "Member joined: **" + member.user.tag + "** (`" + member.id + "`)" }).catch(() => {});
    }
  });

  client.on("messageDelete", async message => {
    if (!message.guild || message.author?.bot) return;
    const settings = getServerSettings(message.guild.id);
    if (!settings.modLogChannelId) return;
    const channel = await message.guild.channels.fetch(settings.modLogChannelId).catch(() => null);
    if (!channel?.isTextBased()) return;
    const content = message.content ? message.content.slice(0, 900) : "(content unavailable)";
    const author = message.author ? "<@" + message.author.id + ">" : "unknown user";
    await channel.send({ content: "Message deleted in <#" + message.channelId + "> by " + author + ":\n> " + content }).catch(error => console.error("[Moderation log]", error));
  });

  client.on("error", error => {
    console.error("[Discord client]", error);
  });

  attachDashboard(client);
  await client.login(DISCORD_TOKEN);
}

start().catch(error => {
  console.error("[Opal startup]", error);
  process.exit(1);
});
