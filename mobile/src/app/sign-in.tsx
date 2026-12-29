import { RacingLine } from '@/components/RacingLine';
import { Logo } from '@/components/Logo';
import { Button, Screen } from '@/components/ui';
import { useAuth } from '@/lib/auth';
export default function SignIn() { const a = useAuth(); return <Screen background={<RacingLine />}><Logo height={44} /><Button label="Look around with demo data" onPress={a.startDemo} /></Screen>; }
