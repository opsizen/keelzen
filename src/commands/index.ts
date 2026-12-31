// Loads every command module so the registry is complete. Import this once from entry points.
import './registry.js';
import './site.js';
import './people.js';
import './design.js';
import './fonts.js';
import './scripts.js';
import './content.js';
import './leads.js';
import './items.js';
import './blog.js';
import './media.js';
import './import.js';
import './import-check.js';
import './publish.js';
import './deploy.js';
import './shop.js';
import './discounts.js';
import './shop-versions.js';
import '../mcp/skill.js';

export { describe, execute, listCommands, getCommand, toolName, type Ctx } from './registry.js';
