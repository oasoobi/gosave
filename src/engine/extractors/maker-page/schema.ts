import { z } from "zod";

export const MakerPageSchema = z.object({
  title: z.string(),
  description: z.string(),
  createdAt: z.string(),
  items: z.array(
    z.object({
      name: z.string(),
      size: z.string(),
      createdAt: z.string(),
      thumbnail: z.string(),
      destination: z.string(),
    })
  ),
  importDestination: z.string(),
});

export type MakerPage = z.infer<typeof MakerPageSchema>;
