// 合成系统
const RECIPES = [
  {
    name: '木板',
    input: [{ id: 5, count: 1 }], // WOOD
    output: { id: 6, count: 4 }, // PLANK
    unlock: null,
  },
  {
    name: '石砖',
    input: [{ id: 3, count: 4 }], // STONE
    output: { id: 8, count: 4 }, // STONEBRICK
    unlock: null,
  },
  {
    name: '砖块',
    input: [{ id: 4, count: 4 }], // SAND
    output: { id: 7, count: 4 }, // BRICK
    unlock: null,
  },
  {
    name: '玻璃',
    input: [{ id: 4, count: 2 }], // SAND
    output: { id: 9, count: 1 }, // GLASS
    unlock: null,
  },
  {
    name: '屋顶',
    input: [{ id: 6, count: 4 }], // PLANK
    output: { id: 15, count: 2 }, // ROOF
    unlock: 'build',
  },
  {
    name: '地板',
    input: [{ id: 6, count: 4 }], // PLANK
    output: { id: 16, count: 2 }, // FLOOR
    unlock: 'build',
  },
  {
    name: '桌子',
    input: [{ id: 6, count: 4 }], // PLANK
    output: { id: 17, count: 1 }, // TABLE
    unlock: 'build',
  },
  {
    name: '箱子',
    input: [{ id: 6, count: 8 }], // PLANK
    output: { id: 18, count: 1 }, // CHEST
    unlock: 'build',
  },
];

export class CraftingSystem {
  constructor(inventory) {
    this.inventory = inventory;
    this.unlockedRecipes = new Set();
  }

  // 解锁配方
  unlockRecipe(name) {
    this.unlockedRecipes.add(name);
  }

  // 获取可用配方
  getUnlockedRecipes() {
    return RECIPES.filter(r => !r.unlock || this.unlockedRecipes.has(r.unlock));
  }

  // 获取所有配方
  getAllRecipes() {
    return RECIPES;
  }

  // 检查配方是否可合成
  canCraft(recipe) {
    for (const input of recipe.input) {
      const have = this.inventory.countItem(input.id);
      if (have < input.count) return false;
    }
    return true;
  }

  // 合成
  craft(recipe) {
    if (!this.canCraft(recipe)) return false;
    
    // 移除材料
    for (const input of recipe.input) {
      this.inventory.removeItemById(input.id, input.count);
    }
    
    // 添加产出
    this.inventory.addItem(recipe.output.id, recipe.output.count || 1);
    
    return true;
  }
}