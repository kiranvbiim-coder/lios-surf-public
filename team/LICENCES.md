# Licences
| Package | Version | Licence | Used for |
|---|---|---|---|
| libsodium-wrappers | 0.8.4 | ISC | signing, sealed boxes, encryption |
| libsodium | 0.8.4 | ISC | the compiled library behind it |
| yjs | see bun.lock | MIT | live document merging |
| lib0, isomorphic.js | see bun.lock | MIT | used by yjs |
| Geist font | file in design/assets | OFL-1.1 | mock screens |
| @types/bun, @types/libsodium-wrappers | see bun.lock | not checked yet | development only |

SHA-256 comes from the runtime (`node:crypto` in Bun).

Used by ui/: react, react-dom, scheduler (MIT). Tests only: happy-dom, @happy-dom/global-registrator, @types/react, @types/react-dom (MIT).

Used by ui/doc (the document screen): @tiptap/core, starter-kit, extension-table, pm 3.32.0 with the extensions they bring (MIT, Tiptap's open packages only), prosemirror-* (MIT, versions as in LiOS Company, held by `overrides` in package.json), linkifyjs, orderedmap, rope-sequence, w3c-keyname (MIT), lib0 (MIT). Tests only: @tiptap/y-tiptap 3.0.7, y-protocols (MIT), typescript (Apache-2.0).

ui/kit/icons.tsx: icon paths from Lucide (ISC), as in LiOS Pi.
