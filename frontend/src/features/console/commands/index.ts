// Registro único de comandos: parser, execução, autocompletar, help e docs/console.md.

import type { CommandDef } from '@/features/console/state/types'
import { costCommands } from './costs'
import { infoCommands } from './info'
import { manageCommands } from './manage'
import { miscCommands } from './misc'
import { powerCommands } from './power'
import { scheduleCommands } from './schedules'
import { secretCommands } from './secrets'
import { sessionCommands } from './session'

export const COMMANDS: CommandDef[] = [
  ...powerCommands,
  ...infoCommands,
  ...scheduleCommands,
  ...costCommands,
  ...secretCommands,
  ...manageCommands,
  ...miscCommands,
  ...sessionCommands,
]
