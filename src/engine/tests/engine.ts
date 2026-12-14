import { AdapterRegistry } from "../registry";
import { ScraperEngine } from "../engine";
import { registerAllAdapters } from "../adapters";

const registry = new AdapterRegistry();
registerAllAdapters(registry);

const engine = new ScraperEngine({ registry });

const target = process.argv[2];

if (!target) {
  console.error("usage: <runner> tests/engine.ts <url>");
  process.exit(1);
}

const result = await engine.scrape(target);

console.log("adapter:", result.adapterId);
console.log("items:", result.items.length);
console.log(result.items.slice(0, 3));
