---
name: flame-systems
description: Flame Engine 14 game systems - quest, dialogue, inventory, combat, save/load, shop, crafting, and more
domain: game-development
version: 2.0.0
tags: [flame, flutter, dart, game-systems, rpg]
---

# Flame Game Systems

Implementation patterns and reference code for 14 common game systems.

## Reference Index

| System | File | Description |
|--------|------|-------------|
| **Quest** | `references/quest.md` | Quest system, objective tracking, rewards |
| **Dialogue** | `references/dialogue.md` | Dialogue system, branching choices, NPCs |
| **Localization** | `references/localization.md` | Multi-language, text management |
| **Inventory** | `references/inventory.md` | Inventory, item stacking, categories |
| **Paper Doll** | `references/paperdoll.md` | Character appearance, equipment visuals |
| **Combat** | `references/combat.md` | Combat system, damage calculation |
| **Skills** | `references/skills.md` | Skill trees, cooldowns, effects |
| **Save/Load** | `references/saveload.md` | Saving, serialization, cloud |
| **Achievement** | `references/achievement.md` | Achievements, unlocks, progress |
| **Shop** | `references/shop.md` | Shop, trading, currency |
| **Crafting** | `references/crafting.md` | Crafting, recipes, materials |
| **Procedural** | `references/procedural.md` | Random generation, Roguelike |
| **Multiplayer** | `references/multiplayer.md` | Multiplayer networking, synchronization |
| **Level Editor** | `references/leveleditor.md` | Level editor, map tools |

## AI Usage Guide

```
Need a quest system?          → Read references/quest.md
Need a dialogue system?       → Read references/dialogue.md
Need multi-language support?  → Read references/localization.md
Need an inventory system?     → Read references/inventory.md
Need equipment appearance?    → Read references/paperdoll.md
Need a combat system?         → Read references/combat.md
Need a skill system?          → Read references/skills.md
Need save functionality?      → Read references/saveload.md
Need an achievement system?   → Read references/achievement.md
Need a shop system?           → Read references/shop.md
Need a crafting system?       → Read references/crafting.md
Need random generation?       → Read references/procedural.md
Need multiplayer networking?  → Read references/multiplayer.md
Need level editing?           → Read references/leveleditor.md
```

## System Dependencies

```
Combat ──→ Skills (skills affect combat)
       ──→ Inventory (equipment affects stats)
       ──→ Paper Doll (equipment appearance)

Quest ──→ Dialogue (NPCs give quests)
      ──→ Achievement (completing quests earns achievements)
      ──→ Inventory (quest reward items)

Shop ──→ Inventory (purchased items go into the inventory)
     ──→ Crafting (purchased materials used for crafting)

Procedural ──→ Combat (generates enemies)
           ──→ Inventory (random drops)
```

## Related Skills

- `flame-core` - Engine core fundamentals
- `flame-templates` - Game genre templates
