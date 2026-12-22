import type { ReactNode } from 'react'
import { Button } from '@/components/ui/button'

export function NextButton({ onClick, children }: { onClick: () => void; children: ReactNode }) {
  return (
    <div>
      <Button variant="outline" onClick={onClick}>
        {children}
      </Button>
    </div>
  )
}
