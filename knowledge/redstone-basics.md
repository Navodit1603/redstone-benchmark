# Redstone component reference

Reference version: 1. Environment: Minecraft Java 26.1.2 on Paper, creative,
peaceful, superflat. This reference describes components and tool mechanics.
Choose circuit layouts yourself and test their behavior in the world.

## World and tools

- Coordinates identify blocks; a walking target identifies the bot's feet.
  X increases east, Z increases south, and Y increases upward.
- `lookup_registry` discovers exact inventory or block identifiers.
  `get_creative_item` obtains a stack without crafting; `get_inventory` lists
  slot numbers. `equip_item` selects an existing stack into the main hand.
- `walk_to` walks without changing terrain. `look_at` turns the bot.
  `observe` gives nearby context; `inspect_block` reads a particular block's
  properties. An unloaded block is unknown, not empty.
- `place_block` obtains no materials automatically. Supply an inventory item
  name and an empty target position. The tool equips that item and clicks a
  solid neighboring face within reach. `attach_face: up` clicks the top of
  the block below the target; `east` clicks the east face of the block west
  of it, and similarly for other directions. This is an attachment face,
  not the new block's facing. The tool sneaks to avoid activating its support.
- Placement aims at the chosen face. Directional blocks follow Minecraft's
  placement rules and the bot's position. Read the resulting `facing` property;
  moving to another side and replacing a block can change orientation.
  `look_at` alone does not override the placement tool's aiming.
- `remove_block` breaks one reachable block with an empty hand and verifies
  the resulting empty space. It does not promise item drops in creative mode.
- Block configuration and activation tools are not available yet. You cannot
  toggle levers, press buttons, change repeater delays or comparator modes,
  or open container inventories through this tool set. They can be placed
  and inspected. A redstone block provides a movable constant power source.
- Placement and removal confirmations describe structural changes. They do
  not prove a circuit works. Inspect inputs, outputs and intermediate states
  after a change; report uncertainty about transient behavior.

## Signals and timing

- Redstone signal strength ranges from 0 (off) to 15. Dust carries signals
  between connected components and loses strength along successive dust blocks.
  A repeater can regenerate a signal to strength 15.
- At normal server speed there are 20 game ticks per second. A redstone tick
  is two game ticks. Real elapsed time grows if the server lags.
- Dust needs support. Neighbor connections and block geometry affect routing;
  adjacency alone does not guarantee a connection. Inspect wire properties
  (`north`, `east`, `south`, `west`, `power`) rather than assuming a layout works.
- Solid blocks can transmit power in specific ways. Glass and other transparent
  blocks do not behave like ordinary solid conductors. Java redstone also
  has update-order and quasi-connectivity behavior: pistons, droppers and
  dispensers can respond to power above them when a relevant update arrives.
  Test the actual placement; do not assume Bedrock behavior.

## Components

| Inventory identifier | Behavior and important state |
| --- | --- |
| `redstone` | Places `redstone_wire`. Routes power on supported surfaces; inspect connection sides and `power`. |
| `redstone_block` | Constant power source. Can be moved by pistons; useful as an input that can be added and removed. |
| `redstone_torch` | Normally powered; turns off when its supporting block is powered. Can attach to the top or side of a block; side placement is `redstone_wall_torch`. Rapid switching can cause burnout. |
| `repeater` | Directional input-to-output transmission. Restores strength to 15 with a default delay of one redstone tick. Delay settings range from one to four redstone ticks; side repeaters/comparators can lock it. Delay adjustment is unavailable here. |
| `comparator` | Directional strength comparison or subtraction. Default compare mode passes the rear strength when neither side is greater. Subtract mode removes the greater side strength from the rear strength, floored at zero. Can read container fullness; mode switching and container loading are unavailable here. |
| `observer` | Watches the block immediately in front of its face and emits a short pulse from the opposite red-dot side when it detects a relevant change. Java `facing` identifies the watched direction, not the output direction. Not every nearby event is observed. |
| `piston` | Extends its head in its `facing` direction when activated, pushing eligible blocks. Push limit is 12 blocks; immovable blocks can stop it. Read `extended`. Retraction does not pull blocks. |
| `sticky_piston` | Pushes like a piston and can pull an eligible block when retracting. Short pulses and Java update timing can alter whether it pulls. Test the full extend/retract cycle. |
| `slime_block`, `honey_block` | Can carry attached neighboring blocks during piston movement, subject to push limits and exceptions. Slime and honey do not stick to each other. |
| `redstone_lamp` | Lights when powered. `lit` is an observable output, but does not establish that other mechanical outputs work. |
| `lever`, `stone_button`, `oak_button` | Manual input components. Their `powered`, attachment and facing properties can be inspected. Activation is deferred. |
| `stone_pressure_plate`, `oak_pressure_plate` | Entity-sensitive inputs. Walking onto a supported plate can activate it; sensitivity differs by material. |
| `hopper` | Transfers items between inventories; its outlet direction matters. Redstone power disables transfer. Current tools do not open or load inventories. |
| `dropper`, `dispenser` | Directional item-handling blocks activated by redstone; dispensers have item-dependent actions. Current tools do not load their contents. |
| `target` | Produces power in response to projectile hits. The current tools do not fire projectiles. |

## Evidence and learning

Observe a starting state, make a small change, and inspect the result. Keep
track of positions, orientations and power sources. Removal can break supported
components and trigger observers, so inspect neighboring blocks after edits.
Short pulses may occur between tool calls; a snapshot cannot measure their duration.

The existing memory tools retain action evidence. `save_skill` currently verifies
inventory postconditions; acquiring a component is not evidence that a circuit
works. Circuit-specific functional verification will be added with benchmark tasks.

## Reference sources

- [Minecraft: Observer](https://www.minecraft.net/en-us/article/block-week-observer)
- [Minecraft: Piston](https://www.minecraft.net/en-us/article/block-week-piston)
- [Minecraft: Comparator](https://www.minecraft.net/en-us/article/taking-inventory--redstone-comparator)
- [Mineflayer API](https://github.com/PrismarineJS/mineflayer/blob/master/docs/api.md)

These component references are background knowledge; the connected server is
the source of truth for version-specific behavior.
