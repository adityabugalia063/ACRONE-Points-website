import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const COMBAT_CATALOG_PATH = path.join(__dirname, '..', 'data', 'fish_combat_catalog.json');
const COMBOS_PATH = path.join(__dirname, '..', 'data', 'combo_abilities.json');

/**
 * Idempotently seeds combat configuration for all 60 fish and 6 synergy combos.
 */
export async function seedFishCombatData(client) {
  const now = Date.now();

  // 1. Seed 60 Fish Combat Configs
  if (fs.existsSync(COMBAT_CATALOG_PATH)) {
    const rawCatalog = fs.readFileSync(COMBAT_CATALOG_PATH, 'utf8');
    const catalogData = JSON.parse(rawCatalog);
    const fishList = catalogData.fish || [];

    for (const f of fishList) {
      await client.execute({
        sql: `INSERT INTO fish_combat_config (
          item_id, hp, attack, defence, speed, role, base_power,
          ability_id, ability_name, ability_effect_type, ability_category,
          ability_description, ability_json, visual_design_hint, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(item_id) DO UPDATE SET
          hp = excluded.hp,
          attack = excluded.attack,
          defence = excluded.defence,
          speed = excluded.speed,
          role = excluded.role,
          base_power = excluded.base_power,
          ability_id = excluded.ability_id,
          ability_name = excluded.ability_name,
          ability_effect_type = excluded.ability_effect_type,
          ability_category = excluded.ability_category,
          ability_description = excluded.ability_description,
          ability_json = excluded.ability_json,
          visual_design_hint = excluded.visual_design_hint,
          updated_at = excluded.updated_at;`,
        args: [
          f.itemId,
          f.baseStats.hp,
          f.baseStats.attack,
          f.baseStats.defence,
          f.baseStats.speed,
          f.role || 'balanced',
          f.basePower,
          f.specialAbility.id,
          f.specialAbility.name,
          f.specialAbility.effectType,
          f.specialAbility.category,
          f.specialAbility.proposedEffect || '',
          JSON.stringify(f.specialAbility),
          f.visualDesignHint || '',
          now
        ]
      });
    }
  }

  // 2. Seed 6 Fish Fight Combos
  if (fs.existsSync(COMBOS_PATH)) {
    const rawCombos = fs.readFileSync(COMBOS_PATH, 'utf8');
    const combosData = JSON.parse(rawCombos);
    const combosList = combosData.combos || [];

    for (const c of combosList) {
      await client.execute({
        sql: `INSERT INTO fish_fight_combos (
          id, name, required_fish_json, description, effect_json,
          activation_condition, priority, active, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?)
        ON CONFLICT(id) DO UPDATE SET
          name = excluded.name,
          required_fish_json = excluded.required_fish_json,
          description = excluded.description,
          effect_json = excluded.effect_json,
          activation_condition = excluded.activation_condition,
          priority = excluded.priority,
          active = excluded.active,
          updated_at = excluded.updated_at;`,
        args: [
          c.id,
          c.name,
          JSON.stringify(c.requiredFish),
          c.description || '',
          JSON.stringify(c.effect),
          c.activation || '',
          c.priority || 10,
          now
        ]
      });
    }
  }
}
