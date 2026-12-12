import Link from '@cloudscape-design/components/link'
import SpaceBetween from '@/shared/components/SpaceBetween/SpaceBetween'

/** Domínios personalizados do projeto, exibidos sob o nome; nada é renderizado sem eles. */
export function ProjectDomains({ domains }: { domains?: string[] }) {
  if (!domains?.length) return null
  return (
    <SpaceBetween direction="horizontal" size="xs">
      {domains.map((domain) => (
        <Link key={domain} href={`https://${domain}`} external fontSize="body-s">
          {domain}
        </Link>
      ))}
    </SpaceBetween>
  )
}
