import { Logo } from '@/components/Logo';
import { RacingLine } from '@/components/RacingLine';
import { Screen, Title } from '@/components/ui';
export default function Home() { return <Screen background={<RacingLine />}><Logo /><Title>Home</Title></Screen>; }
