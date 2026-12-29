# Opal

Opal is a slash-command Discord administration bot built with Node.js 22 and discord.js v14.

## Setup

1. Set `DISCORD_TOKEN` and `CLIENT_ID` as environment variables in your hosting panel.
2. Run `npm install`.
3. Run `npm run deploy` once to register global slash commands.
4. Run `npm start`.

Global command updates can take time to propagate through Discord.

## Altare

- Runtime: Node.js 22
- Install command: `npm install`
- Startup command: `npm start`

Do not commit `.env`. Use the hosting panel's environment variables instead.

## Commands

Moderation: `/ban`, `/kick`, `/timeout`, `/untimeout`, `/warn`, `/warnings`, `/clearwarnings`, `/purge`.

Channels and roles: `/slowmode`, `/lock`, `/unlock`, `/addrole`, `/removerole`, `/nickname`.

Community: `/announce`, `/poll`, `/say`.

Information: `/ping`, `/serverinfo`, `/userinfo`, `/avatar`, `/roleinfo`, `/channelinfo`, `/botinfo`, `/help`.

Warning records are stored in `database/warnings.json`. Use persistent storage/backups on the host before relying on this for important moderation history.
