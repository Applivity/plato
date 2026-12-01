/**
 * The vendored codecs are plain JavaScript with no TypeScript declarations.
 * Their provenance and checksums live in packages/core/vendor/image-codecs/
 * (PROVENANCE.md, FILES.sha256). Typing the generated glue here would restate
 * it; `imageCodecs.ts` is the only consumer and casts at each boundary.
 */
declare module '#image-codecs/*';
