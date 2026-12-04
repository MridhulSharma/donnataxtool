/**
 * Immutability at the registry's trust boundaries.
 *
 * Object.freeze is shallow and does nothing to a Map's contents, so trusted
 * data is protected three ways:
 *
 *   - plain data is deep-frozen (`deepFreeze`), or copied first and then
 *     deep-frozen (`snapshot`) when someone else may still hold a reference;
 *   - keyed collections are `FrozenIndex`es: the entries live in a private
 *     field, the class exposes only ReadonlyMap's reading methods, and the
 *     instance itself is frozen, so nothing can add, replace or remove an
 *     entry through it, its prototype or its iterators;
 *   - every value an index hands out is itself deep-frozen.
 */

/** Freeze a graph of plain data (objects and arrays) all the way down. Returns the same graph. */
export function deepFreeze<T>(value: T): T {
  const pending: unknown[] = [value]
  const seen = new Set<object>()
  while (pending.length) {
    const next = pending.pop()
    if (!next || typeof next !== 'object' || seen.has(next)) continue
    seen.add(next)
    Object.freeze(next)
    for (const child of Object.values(next)) pending.push(child)
  }
  return value
}

/**
 * A deep-frozen copy of plain data. A structured clone keeps `undefined`,
 * nested arrays and numbers exactly; it refuses functions and class
 * instances, which trusted data never contains.
 */
export function snapshot<T>(value: T): T {
  return deepFreeze(structuredClone(value))
}

/** A read-only keyed index. Its entries cannot be changed after construction. */
export class FrozenIndex<K, V> implements ReadonlyMap<K, V> {
  readonly #entries: Map<K, V>

  constructor(entries: Iterable<readonly [K, V]>) {
    this.#entries = new Map(entries)
    Object.freeze(this)
  }

  get size(): number {
    return this.#entries.size
  }
  get(key: K): V | undefined {
    return this.#entries.get(key)
  }
  has(key: K): boolean {
    return this.#entries.has(key)
  }
  forEach(callback: (value: V, key: K, map: ReadonlyMap<K, V>) => void, thisArg?: unknown): void {
    for (const [key, value] of this.#entries) callback.call(thisArg, value, key, this)
  }
  // Generators, so an iterator never exposes the private Map.
  *entries(): MapIterator<[K, V]> {
    for (const [key, value] of this.#entries) yield [key, value]
  }
  *keys(): MapIterator<K> {
    yield* this.#entries.keys()
  }
  *values(): MapIterator<V> {
    yield* this.#entries.values()
  }
  [Symbol.iterator](): MapIterator<[K, V]> {
    return this.entries()
  }
}
Object.freeze(FrozenIndex.prototype)
Object.freeze(FrozenIndex)
