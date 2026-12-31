import type { z } from "zod";
import { invalidInput } from "../contract/index.ts";

/** 校验入参并填入默认值。 */
export function parse<T>(schema: z.ZodType, input: unknown): T {
  const parsed = schema.safeParse(input);
  if (parsed.success) return parsed.data as T;
  throw invalidInput(
    parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
  );
}
