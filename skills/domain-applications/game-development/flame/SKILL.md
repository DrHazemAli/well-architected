---
schema: "1.0"
name: flame-game-dev
version: "2.2.0"
description: Complete guide to Flame Engine 2D game development - core, systems, templates, deployment
domain: game-development
triggers:
  keywords:
    primary: [flame, flame engine, flutter game, 2d game flutter, FlameGame]
    secondary: [SpriteComponent, SpriteAnimationComponent, collision detection flutter, flame_audio, flame_tiled]
  context_boost: [flutter, dart, mobile game, cross-platform game, hyper-casual, platformer, roguelike]
  context_penalty: [unity, godot, unreal, 3d game]
  priority: high
dependencies:
  prerequisites: [flutter, dart]
  related: [game-design, mobile]
---

# Flame Engine 2D Game Development

A complete guide to Flame Engine game development, covering core fundamentals, 14 game systems, and 3 game genre templates.

## Sub-Skills Index

| Skill | Description | Reference Count |
|-------|-------------|-----------------|
| **flame-core** | Engine core fundamentals | 10 references |
| **flame-systems** | 14 game systems | 14 references |
| **flame-templates** | Game genre templates | 3 references |

## Quick Navigation

### flame-core (Core Fundamentals)
```
components.md   - Component lifecycle, types
input.md        - Touch, keyboard, joystick
collision.md    - Collision detection, Hitbox
camera.md       - Camera, HUD, viewport
animation.md    - Sprite animation, Effects
scenes.md       - RouterComponent, Overlays, UI
audio.md        - Sound effects, background music
particles.md    - Particle system, visual effects
performance.md  - Performance optimization, best practices
debug.md        - Debug mode, logging
```

### flame-systems (Game Systems)
```
quest.md        - Quest system           achievement.md - Achievement system
dialogue.md     - Dialogue system        shop.md        - Shop system
localization.md - Localization system    crafting.md    - Crafting system
inventory.md    - Inventory system       procedural.md  - Procedural generation
paperdoll.md    - Paper doll system      multiplayer.md - Multiplayer networking
combat.md       - Combat system          leveleditor.md - Level editor
skills.md       - Skill system
saveload.md     - Save system
```

### flame-templates (Game Templates)
```
rpg.md          - Turn-based/action RPG
platformer.md   - Side-scrolling platformer
roguelike.md    - Procedurally generated dungeons
```

## AI Usage Guide

```
# Basic questions
Need to learn Flame?            → Read flame-core/SKILL.md first
Need a specific feature?        → Read the matching reference from the flame-core index

# System implementation
Need a quest/dialogue system?   → Read flame-systems/references/quest.md or dialogue.md
Need a combat system?           → Read flame-systems/references/combat.md + skills.md
Need save functionality?        → Read flame-systems/references/saveload.md
Need multiplayer networking?    → Read flame-systems/references/multiplayer.md

# Complete games
Making an RPG?                  → Read flame-templates/references/rpg.md
Making a platformer?            → Read flame-templates/references/platformer.md
Making a Roguelike?             → Read flame-templates/references/roguelike.md

# Deployment and release
Releasing a game?               → See the "Deployment Platforms" section below
```

## Use Cases

According to [Filip Hráček's benchmark tests](https://filiph.net/text/benchmarking-flutter-flame-unity-godot.html), Flame compared with other engines:

### Flame Strengths
| Item | Flame | Unity/Godot |
|------|-------|-------------|
| **Startup time** | Fastest | Slower |
| **Package size** | Smaller | Larger |
| **Learning curve** | Friendly for Flutter developers | Requires learning new tools |
| **Cross-platform** | One codebase, 6 platforms | Requires per-platform adaptation |
| **Hot reload** | Supported | Partially supported |

### Flame Limitations
| Item | Flame | Unity/Godot |
|------|-------|-------------|
| **Max entity count** | ~Several hundred | Thousands |
| **3D support** | None | Full |
| **Physics engine** | Basic (Forge2D) | Full |
| **Editor** | No visual editor | Full IDE |

### Recommended Uses for Flame
- ✅ **Casual games**: card games, puzzles, brain teasers, quizzes
- ✅ **Hyper-casual**: simple mechanics, quick play sessions
- ✅ **Story-driven**: visual novels, interactive stories
- ✅ **2D platformers**: side-scrollers, Metroidvania
- ✅ **Turn-based games**: tactics, RPG, board games
- ✅ **Games embedded in Flutter apps**: mini-games, interactive elements

### Not Recommended for Flame
- ❌ **Large numbers of entities**: bullet hell, RTS, large-scale battles
- ❌ **3D games**: any game that requires 3D rendering
- ❌ **Physics-intensive**: complex physics simulation, racing
- ❌ **AAA games**: high-fidelity graphics, complex visual effects

## Quick Start

```bash
flutter create my_game && cd my_game
flutter pub add flame
flutter pub add flame_audio       # optional
flutter pub add flame_tiled       # optional
```

```dart
import 'package:flame/game.dart';
import 'package:flutter/material.dart';

void main() => runApp(GameWidget(game: MyGame()));

class MyGame extends FlameGame with HasCollisionDetection {
  @override
  Future<void> onLoad() async {
    camera.viewfinder.anchor = Anchor.topLeft;
    // Start building your game!
  }
}
```

## Deployment Platforms

Flame is built on Flutter and supports multi-platform deployment:

| Platform | Distribution Channel | Command |
|------|----------|------|
| **iOS** | App Store | `flutter build ios --release` |
| **Android** | Google Play | `flutter build apk --release` |
| **Web** | itch.io / GitHub Pages | `flutter build web --release` |
| **macOS** | App Store / standalone | `flutter build macos --release` |
| **Windows** | Steam / standalone | `flutter build windows --release` |
| **Linux** | Steam / standalone | `flutter build linux --release` |

### Publishing to itch.io (Web)

```bash
# 1. Build the Web version
flutter build web --release --web-renderer canvaskit

# 2. Upload the build/web folder to itch.io

# 3. itch.io settings
#    - Kind of project: HTML
#    - Embed options: Click to launch in fullscreen
```

### Publishing to Google Play (Android)

```bash
# 1. Create a keystore
keytool -genkey -v -keystore ~/my-game.jks -keyalg RSA -keysize 2048 -validity 10000 -alias my-game

# 2. Configure android/key.properties
storePassword=<password>
keyPassword=<password>
keyAlias=my-game
storeFile=~/my-game.jks

# 3. Build the App Bundle
flutter build appbundle --release

# 4. Upload build/app/outputs/bundle/release/app-release.aab
```

### Publishing to Steam (Desktop)

```bash
# 1. Build the Desktop version
flutter build windows --release  # or macos / linux

# 2. Package with the Steamworks SDK
#    - Configure app_build.vdf
#    - Upload to Steam Partner

# 3. Adding Steam achievements integration is recommended
#    flutter pub add steamworks
```

## Dependency Graph

```
flame/ (this index)
    │
    ├── flame-core (Core Fundamentals)
    │   └── 10 reference files
    │
    ├── flame-systems (Game Systems)
    │   └── 14 reference files
    │
    └── flame-templates (Game Templates)
        └── 3 reference files
```

## Best Practices

1. **Load on demand** - Read only the references you need, to save tokens
2. **Core first** - Get familiar with flame-core first, then expand into systems
3. **Template reference** - Use a template as the starting point and add systems as needed
4. **Modular** - Each system is independent and can be combined

## Version History

- v2.2.0 - Added use cases, benchmark data
- v2.1.0 - Added Audio, Particles, Performance, deployment guide
- v2.0.0 - Refactored into a modular architecture
- v1.0.0 - Initial version
