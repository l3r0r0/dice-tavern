# Changelog

## Unreleased

- Cheating: the player now rolls the skill check in the dnd5e roll dialog on their own client (advantage, disadvantage, situational bonus; no chat message). Closing the dialog cancels the cheat. The GM's client checks the result (a whole number from −10 to 60, otherwise `bad-roll`) and still computes passive Perception itself.
- Peek: the die value reaches the player only when the GM presses "Show the value" on the card; "Don't show" tells the player they saw nothing. Showing is decided once per card, within its round, and apart from "caught / not caught". Nobody but the cheater gets anything about it.

- Window: resizable from the compact minimum up to 95% of the screen. The table (cups, dice, portraits, names, bid plate) scales with it and keeps its round shape; the action bar, log and side panel keep their size. Each user's size is remembered on their client, separately with and without the side panel.
- Peek: the "The GM decides…" / "Couldn't make anything out" status under the target cup now wraps instead of being cut off, with an icon and a tooltip.

## 0.1.0

- Liar's Dice for the GM and players with seats bound to Actors (name and portrait).
- Private dice delivered per player; GM-authoritative table.
- Cheating (peek / swap) through dnd5e skill checks with GM adjudication and four penalties.
- Compact tavern-style window, rules panel, animations, English and Russian.
