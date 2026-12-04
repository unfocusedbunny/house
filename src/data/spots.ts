// Storage spots: the places things can live. `object` is the name of the piece in the 3D model.
// Rename labels freely; add aliases for the words you'd actually type.
// `from`: the side to look from (N = the door side), when the automatic guess shows its back.
// `near`: how high the camera looks from for "Look inside" (degrees), where the stairs would be in the way
export type SpotView = { from?: 'N' | 'S' | 'E' | 'W'; el?: number; near?: number };
// `mine`: a pin you dropped yourself (no furniture, just a point in the house)
export type SpotDef = { id: string; label: string; room: string; object: string; aliases: string[]; view?: SpotView; mine?: boolean };

export const SPOTS: SpotDef[] = [
  { id: 'shoe-rack', label: 'Shoe rack', room: 'Hall', object: 'Shoe_Rack', aliases: ['shoes', 'shoe shelf', 'cubbies', 'under the stairs'], view: { from: 'N', el: 24 } },
  { id: 'stair-cupboard', label: 'Stair cupboard', room: 'Hall', object: 'Stair_Cupboard', aliases: ['under stair', 'cupboard under the stairs', 'stairs'], view: { from: 'W', el: 30 } },
  { id: 'kitchen-wall', label: 'Kitchen wall cupboards', room: 'Kitchen', object: 'Kitchen_Wall_Cupboards', aliases: ['kitchen cupboard', 'top cupboards', 'upper cabinets'], view: { from: 'N', el: 38, near: 52 } },
  { id: 'kitchen-drawers', label: 'Kitchen drawers', room: 'Kitchen', object: 'Kitchen', aliases: ['kitchen', 'counter', 'drawer', 'base cupboards'], view: { from: 'N', el: 40, near: 52 } },
  { id: 'fridge', label: 'Fridge', room: 'Kitchen', object: 'Kitchen_Fridge_Oven', aliases: ['freezer', 'oven'], view: { from: 'N', el: 38, near: 52 } },
  { id: 'pantry', label: 'Pantry', room: 'Kitchen', object: 'Kitchen_Pantry', aliases: ['larder', 'food', 'pull-outs', 'tall cupboard', 'kitchen'], view: { from: 'N', el: 34, near: 52 } },
  { id: 'tv-bench', label: 'TV bench', room: 'Living room', object: 'TV_Bench', aliases: ['tv', 'tv unit', 'media'], view: { from: 'N', el: 40 } },
  { id: 'bookshelf', label: 'Bookshelf', room: 'Living room', object: 'Bookshelf_Living', aliases: ['books', 'shelf', 'bookcase', 'living room'], view: { from: 'S', el: 30 } },
  { id: 'mirror-1', label: 'Mirror cabinet 1', room: 'Bathroom', object: 'Bath_Mirror_Cabinet_S', aliases: ['mirror', 'bathroom mirror'] },
  { id: 'mirror-2', label: 'Mirror cabinet 2', room: 'Bathroom', object: 'Bath_Mirror_Cabinet_N', aliases: ['mirror', 'bathroom mirror'] },
  { id: 'bath-cabinet', label: 'Bathroom cabinet', room: 'Bathroom', object: 'Bath_Cabinet', aliases: ['bathroom', 'vanity', 'under the sink'], view: { from: 'N', el: 40, near: 52 } },
  { id: 'bedside', label: 'Bedside tables', room: 'Bedroom', object: 'Side_Tables_Master', aliases: ['nightstand', 'bedside', 'bedroom'], view: { from: 'W', el: 45 } },
  { id: 'wardrobe', label: 'Wardrobe', room: 'Bedroom', object: 'Wardrobe_Master', aliases: ['closet', 'clothes', 'rail', 'hanging', 'bedroom'], view: { from: 'E', el: 32 } },
  { id: 'bookcase', label: 'Bookcase', room: 'Guest room', object: 'Bookcase_Guest', aliases: ['books', 'shelf', 'guest room'], view: { from: 'W', el: 38 } },
  { id: 'desk', label: 'Desk', room: 'Guest room', object: 'Desk_Miguel', aliases: ['office', 'computer', 'study', 'work', 'guest room'], view: { from: 'E', el: 40 } },
  { id: 'attic-1', label: 'Attic drawers 1', room: 'Attic', object: 'Attic_Drawers_NW', aliases: ['attic', 'attic drawer'], view: { from: 'S' } },
  { id: 'attic-2', label: 'Attic drawers 2', room: 'Attic', object: 'Attic_Drawers_NE', aliases: ['attic', 'attic drawer'], view: { from: 'S' } },
  { id: 'attic-3', label: 'Attic drawers 3', room: 'Attic', object: 'Attic_Drawers_SW', aliases: ['attic', 'attic drawer'], view: { from: 'N' } },
  { id: 'attic-4', label: 'Attic drawers 4', room: 'Attic', object: 'Attic_Drawers_SE', aliases: ['attic', 'attic drawer'], view: { from: 'N' } },
  { id: 'steel-box', label: 'Rusty steel box', room: 'Garden', object: 'Rusty_Steel_Box', aliases: ['garden box', 'outdoor box', 'yard'] },
  { id: 'crate', label: 'Garden crate', room: 'Garden', object: 'Crate', aliases: ['crate', 'garden'] },
];

