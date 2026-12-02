// Ícones da interface (Phosphor, peso "regular"): traço humanista, bem diferente do conjunto genérico de contornos.

import {
  Article,
  CalendarDots,
  CaretRight,
  Check,
  CurrencyDollar,
  ClockCounterClockwise,
  Funnel,
  Key,
  DotsThree,
  MagnifyingGlass,
  Moon,
  type Icon as PhosphorIcon,
  SignOut,
  SlidersHorizontal,
  Square,
  SquaresFour,
  Stack,
  Sun,
  TerminalWindow,
  UsersThree,
  X,
} from '@phosphor-icons/react'

const ICONS = {
  overview: SquaresFour,
  projects: Stack,
  schedules: CalendarDots,
  costs: CurrencyDollar,
  secrets: Key,
  history: ClockCounterClockwise,
  logs: Article,
  settings: SlidersHorizontal,
  users: UsersThree,
  more: DotsThree,
  console: TerminalWindow,
  logout: SignOut,
  search: MagnifyingGlass,
  sun: Sun,
  moon: Moon,
  check: Check,
  filter: Funnel,
  chevron: CaretRight,
  close: X,
  stop: Square,
} satisfies Record<string, PhosphorIcon>

export type IconName = keyof typeof ICONS

export function Icon({ name }: { name: IconName }) {
  const Glyph = ICONS[name]
  return <Glyph className="icon" aria-hidden="true" />
}
