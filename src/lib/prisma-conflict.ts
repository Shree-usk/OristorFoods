import { Prisma } from "@/generated/prisma/client";

export function isUniqueConstraintViolation(error: unknown): error is Prisma.PrismaClientKnownRequestError {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

/**
 * Every column participating in a violated unique constraint/index (more
 * than one for a composite `@@unique`). `@prisma/adapter-pg` reports this
 * under `meta.driverAdapterError.cause.constraint`, never the classic
 * `meta.target` shape Prisma's own docs describe for the built-in query
 * engine (checked last, as a fallback, in case that ever changes back).
 *
 * The adapter's own shape changed between Prisma 7.8 and 7.10: a
 * `constraint.fields` array of raw, sometimes double-quoted column names
 * (`"productId"`) became a single `constraint.index` string — the full
 * index name, `<ModelName>_<col1>_..._key` — with no quoting. Both are
 * parsed here so this one call site is the only thing that needs to
 * change if the shape moves again, instead of every caller re-deriving it.
 */
export function uniqueConstraintFields(error: Prisma.PrismaClientKnownRequestError): string[] | undefined {
  const meta = error.meta as
    | {
        target?: unknown;
        modelName?: unknown;
        driverAdapterError?: { cause?: { constraint?: { fields?: unknown; index?: unknown } } };
      }
    | undefined;

  const legacyFields = meta?.driverAdapterError?.cause?.constraint?.fields;
  if (Array.isArray(legacyFields) && legacyFields.every((field) => typeof field === "string")) {
    return legacyFields.map((field) => field.replaceAll('"', ""));
  }

  const index = meta?.driverAdapterError?.cause?.constraint?.index;
  if (typeof index === "string") {
    const modelName = typeof meta?.modelName === "string" ? meta.modelName : undefined;
    const withoutModel = modelName && index.startsWith(`${modelName}_`) ? index.slice(modelName.length + 1) : index;
    const fieldPortion = withoutModel.replace(/_key$/, "");
    if (fieldPortion) return fieldPortion.split("_");
  }

  const target = meta?.target;
  if (Array.isArray(target)) return target as string[];
  if (typeof target === "string") return [target];

  return undefined;
}

/** The first conflicting column — convenient wherever only one column can ever be involved. */
export function conflictField(error: Prisma.PrismaClientKnownRequestError): string | undefined {
  return uniqueConstraintFields(error)?.[0];
}
