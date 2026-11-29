import './ProjectDomains.css'

/** Domínios personalizados do projeto, exibidos sob o nome; nada é renderizado sem eles. */
export function ProjectDomains({ domains }: { domains?: string[] }) {
  if (!domains?.length) return null
  return (
    <div className="project-domains">
      {domains.map((domain) => (
        <a key={domain} href={`https://${domain}`} target="_blank" rel="noreferrer" className="subtle">
          {domain}
        </a>
      ))}
    </div>
  )
}
