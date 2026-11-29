// The RGA CRDT, TypeScript version. Pure code: no React, no network.
export { HEAD, charId, compareIds, idKey, idToString, isHead, type CharId } from './charId'
export type { Delete, Insert, Op } from './ops'
export { opFromJson, opFromObject, opToJson } from './opJson'
export { Replica, type TextChange } from './replica'
