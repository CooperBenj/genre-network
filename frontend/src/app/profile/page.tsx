import { Profile } from '@/components/profile';
import { genres } from '@/lib/catalog';

export default function ProfilePage() {
  return <Profile genres={genres} />;
}
