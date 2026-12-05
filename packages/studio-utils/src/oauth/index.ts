/**
 * Decodes the standard OAuth space-delimited `scope` claim. Declared in `@vertesia/common`, next to the scope
 * constants, so that packages which only need the parser do not depend on this one.
 */
export { parseOAuthScope } from '@vertesia/common';
