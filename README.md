# Dice Tavern

Foundry VTT 14 module: a tavern dice game for the GM and several players. First game: **Liar's Dice** ("Верю — не верю").

Каждый сидит за круглым столом своим персонажем (имя и портрет берутся из Actor), смотрит только свои кости, называет ставку или говорит «Не верю!». Можно мухлевать через проверки навыков dnd5e; заметили или нет и каким будет наказание, решает Мастер.

## Install

Manifest URL: `https://github.com/l3r0r0/dice-tavern/releases/latest/download/module.json`

Requires Foundry VTT 14. Works best with dnd5e 6.x (cheating uses the character's Sleight of Hand / Perception); other systems use a plain d20 + skill modifier fallback.

## How to play

1. The GM clicks **Tavern** in the token controls (or presses `Alt+D`) and opens the lobby.
2. Players click **Sit down** (their character is used; if they own several, they pick one). The GM can add NPCs from a list or by dragging an Actor onto the window, reorder seats and set the number of dice (default 5).
3. The GM presses **Start**. Everyone rolls under a cup and sees only their own dice.
4. In turn (clockwise) a seat either raises the bid ("N dice showing V" across *all* dice at the table: more dice, or the same count with a higher face) or says **Don't believe!**. Dice are revealed: if the bid holds (at least N found) the challenger loses a die, otherwise the bidder does. Last seat with dice wins. Ones are not wild.
5. The 📖 button in the window header shows the rules.

### Cheating

Players can **peek** under an opponent's cup (Perception) or **swap** one of their own dice (Sleight of Hand).

- The player rolls the check on their own client in the system's usual dialog (advantage / normal / disadvantage, situational bonus); nothing appears in chat, whatever roll mode is picked there. Closing the dialog without rolling cancels the cheat. Actors without a skill sheet (not a character or NPC) and other systems get a quiet d20 + skill modifier instead. The GM's client accepts the result only as a whole number from −10 to 60 and works out the opponents' passive Perception itself.
- **Swap**: the chosen die is rerolled at once.
- **Peek**: the GM's client picks a random die of the target, but the player does not see it yet: only "The GM decides…" next to that cup. On the card the GM presses **Show the value** (the player sees the die) or **Don't show** (the player sees "Couldn't make anything out"). This can be done once per card while its round lasts. Nobody else learns anything about it.
- Only the GM sees the cheat card (who, the die and its value for a peek, the roll, opponents' passive Perception, a hint "probably noticed") and decides separately, in any order: caught or not, and the penalty — lose a die, bid rejected, expelled from the table, or a warning.

## Window

The table window can be resized by its lower-right corner. The smallest size is the compact layout (about 600 px wide, about 870 px with the rules panel open); the largest is 95% of the screen. The round table, cups, dice, portraits, seat names and the bid plate scale together and keep their shape; the action bar, the log and the side panel stay at their normal size, and the side panel keeps its width.

Each user's window size is remembered on their own client between sessions, separately with and without the side panel, and restored when the window opens or the panel is toggled.

## Privacy model

The table state lives only in the GM's browser. Each player receives over the socket only their own dice; opponents' dice are sent to everyone only after the reveal. If the GM reloads the page, the table closes.

## Settings

Tavern name, dice per seat, cheating on/off, show the log to players.

## Development

```
npm test        # engine, privacy projection, session, rendering (node --test)
```

The module is plain ESM, no build step. Specification and design: `openspec/`.

## License

MIT
