// Starlight's docs collection: every page under src/content/docs, with Starlight's frontmatter schema.
import { defineCollection } from 'astro:content';
import { docsLoader } from '@astrojs/starlight/loaders';
import { docsSchema } from '@astrojs/starlight/schema';
/** The site's only collection, `docs`, which Starlight requires. */
export const collections = { docs: defineCollection({ loader: docsLoader(), schema: docsSchema() }) };
