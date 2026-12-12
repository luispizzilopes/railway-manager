import CloudscapeSpaceBetween, { type SpaceBetweenProps } from '@cloudscape-design/components/space-between'
import { Children, Fragment, type ReactNode, isValidElement } from 'react'

/** Achata fragmentos: o `SpaceBetween` do Cloudscape trata `<>…</>` como um único filho e deixa os itens colados. */
function flatten(children: ReactNode): ReactNode[] {
  return Children.toArray(children).flatMap((child) =>
    isValidElement<{ children?: ReactNode }>(child) && child.type === Fragment ? flatten(child.props.children) : [child],
  )
}

export default function SpaceBetween({ children, ...props }: SpaceBetweenProps) {
  return <CloudscapeSpaceBetween {...props}>{flatten(children)}</CloudscapeSpaceBetween>
}
