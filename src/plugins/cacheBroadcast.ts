interface TieredCacheDeleteMessage {
  protocol: 'npora-cache:1'
  source: string
  action: 'delete'
  fingerprint: string
}

interface TieredCacheClearMessage {
  protocol: 'npora-cache:1'
  source: string
  action: 'clear'
}

export type TieredCacheMessage =
  | TieredCacheDeleteMessage
  | TieredCacheClearMessage

export function fingerprintCacheKey(key: string): string {
  let hash = 2166136261

  for (let index = 0; index < key.length; index += 1) {
    hash ^= key.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }

  return (hash >>> 0).toString(36)
}

export function isTieredCacheMessage(value: unknown): value is TieredCacheMessage {
  if (!value || typeof value !== 'object') {
    return false
  }

  const message = value as {
    protocol?: unknown
    source?: unknown
    action?: unknown
    fingerprint?: unknown
  }

  return message.protocol === 'npora-cache:1' &&
    typeof message.source === 'string' &&
    (
      message.action === 'clear' ||
      (
        message.action === 'delete' &&
        typeof message.fingerprint === 'string' &&
        message.fingerprint.length <= 16
      )
    )
}
