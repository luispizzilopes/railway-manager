import Link, { type LinkProps } from '@cloudscape-design/components/link'
import { useNavigate } from 'react-router'

/** Link do Cloudscape que navega pelo roteador (sem recarregar), o clique com Ctrl/Cmd continua abrindo em nova aba (o Cloudscape não dispara `onFollow` nesses casos). */
export function RouterLink({ to, ...rest }: Omit<LinkProps, 'href' | 'onFollow'> & { to: string }) {
  const navigate = useNavigate()
  return (
    <Link
      {...rest}
      href={to}
      onFollow={(e) => {
        if (e.detail.external) return
        e.preventDefault()
        navigate(to)
      }}
    />
  )
}
