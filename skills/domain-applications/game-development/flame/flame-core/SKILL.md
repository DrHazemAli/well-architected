---
name: flame-core
description: Flame Engine core fundamentals - components, input, collision, camera, animation, scenes
domain: game-development
version: 2.0.0
tags: [flame, flutter, dart, 2d-games, game-engine]
---

# Flame Core Fundamentals

Flame Engine core fundamentals, covering the component system, input handling, collision detection, camera, animation, and scene management.

## Quick Start

```bash
flutter create my_game && cd my_game
flutter pub add flame
flutter pub add flame_audio       # Optional
flutter pub add flame_tiled       # Optional
```

```dart
import 'package:flame/game.dart';
import 'package:flutter/material.dart';

void main() => runApp(GameWidget(game: MyGame()));

class MyGame extends FlameGame with HasCollisionDetection {
  @override
  Future<void> onLoad() async {
    camera.viewfinder.anchor = Anchor.topLeft;
  }
}
```

## Reference Index

| Topic | File | Description |
|-------|------|-------------|
| **Components** | `references/components.md` | Component lifecycle, types, best practices |
| **Input** | `references/input.md` | Touch, keyboard, joystick input handling |
| **Collision** | `references/collision.md` | Collision detection, Hitbox types |
| **Camera** | `references/camera.md` | Camera setup, following, HUD |
| **Animation** | `references/animation.md` | Sprite animation, Effects system |
| **Scenes** | `references/scenes.md` | RouterComponent, Overlays, UI |
| **Audio** | `references/audio.md` | Sound effects, background music, AudioPool |
| **Particles** | `references/particles.md` | Particle system, visual effects, explosion effects |
| **Performance** | `references/performance.md` | Performance optimization, best practices, common issues |
| **Debug** | `references/debug.md` | Debug mode, logging, performance monitoring |

## AI Usage Guide

```
Need to understand the component system? → Read references/components.md
Need to handle input?                    → Read references/input.md
Need collision detection?                → Read references/collision.md
Need camera setup?                       → Read references/camera.md
Need animation effects?                  → Read references/animation.md
Need scene management/UI?                → Read references/scenes.md
Need sound effects/music?                → Read references/audio.md
Need particle effects?                   → Read references/particles.md
Need performance optimization?           → Read references/performance.md
Need debugging/logging?                  → Read references/debug.md
```

## Component Types Quick Reference

| Type | Use Case |
|------|----------|
| `Component` | Logic only |
| `PositionComponent` | Has position/size |
| `SpriteComponent` | Static image |
| `SpriteAnimationComponent` | Animated sprite |
| `SpriteAnimationGroupComponent` | Multiple states |

## Related Skills

- `flame-systems` - 14 game systems (quests, dialogue, inventory, etc.)
- `flame-templates` - Game genre templates (RPG, platformer, Roguelike)
