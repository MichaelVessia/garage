import * as Option from 'effect/Option'
import * as Schema from 'effect/Schema'

import { applyCommandPolicy } from '../vcs-command-policy.js'

const BashToolInput = Schema.fromJsonString(
  Schema.Struct({ tool_name: Schema.Literal('Bash'), tool_input: Schema.Struct({ command: Schema.String }) })
)

export function hookDecision(input: string) {
  const request = Schema.decodeOption(BashToolInput)(input)
  const reason = Option.isSome(request) ? applyCommandPolicy(request.value.tool_input.command) : Option.none()
  if (Option.isSome(reason)) {
    return {
      hookSpecificOutput: {
        hookEventName: 'PreToolUse',
        permissionDecision: 'deny',
        permissionDecisionReason: reason.value,
      },
    }
  }
  return {}
}

if (import.meta.main) {
  const output = hookDecision(await Bun.stdin.text())
  const json = Schema.encodeOption(Schema.fromJsonString(Schema.Unknown))(output)
  await Bun.write(
    Bun.stdout,
    Option.getOrElse(json, () => '{}')
  )
}
