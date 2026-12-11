/** Block ids as stored in the voxel grid. `0` is air. */
export const Block = {
  Air: 0,
  Dirt: 2,
  Grass: 1,
  Leaves: 6,
  Planks: 7,
  Sand: 4,
  Stone: 3,
  Torch: 8,
  Wood: 5,
} as const;

export type BlockId = (typeof Block)[keyof typeof Block];

/** Base colour (hex) per block id; the renderer shades it per face. */
export const BLOCK_COLOR: Record<number, number> = {
  [Block.Dirt]: 0x86603D,
  [Block.Grass]: 0x5DA13E,
  [Block.Leaves]: 0x3C7A2E,
  [Block.Planks]: 0xB58A52,
  [Block.Sand]: 0xD9C98A,
  [Block.Stone]: 0x7D8086,
  [Block.Torch]: 0xFFD25A,
  [Block.Wood]: 0x6B4A2B,
};

export const BLOCK_NAME: Record<number, string> = {
  [Block.Dirt]: 'Dirt',
  [Block.Grass]: 'Grass',
  [Block.Leaves]: 'Leaves',
  [Block.Planks]: 'Planks',
  [Block.Sand]: 'Sand',
  [Block.Stone]: 'Stone',
  [Block.Torch]: 'Torch',
  [Block.Wood]: 'Wood',
};

/** What the hotbar offers, in key order 1..6. */
export const HOTBAR: readonly BlockId[] = [Block.Grass, Block.Dirt, Block.Stone, Block.Planks, Block.Sand, Block.Torch];

/** How much a block dims the light entering it, 0 to 15; a block not listed stops light (15). Air, like the torch, lets it all through. */
export const BLOCK_OPACITY: Record<number, number> = {
  [Block.Air]: 0,
  [Block.Leaves]: 1,
  [Block.Torch]: 0,
};

/** The block light a block gives off, 0 to 15; a block not listed gives none. */
export const BLOCK_EMISSION: Record<number, number> = {
  [Block.Torch]: 14,
};

export function isSolid(id: number): boolean {
  return id !== Block.Air;
}
