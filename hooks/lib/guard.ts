/** 値が並びでない object（YAML・JSON のマッピング）かを判定し、`Record<string, unknown>` に絞る */
export const isRecord = (value: unknown): value is Record<string, unknown> => {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** 値が全ての要素を文字列に持つ並びかを判定し、`string[]` に絞る（空の並びも真） */
export const isStringArray = (value: unknown): value is string[] => {
  return Array.isArray(value) && value.every((item) => typeof item === 'string')
}
