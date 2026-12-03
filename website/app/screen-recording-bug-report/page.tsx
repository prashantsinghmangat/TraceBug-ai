import { UseCasePage, useCaseMetadata } from "@/components/UseCasePage";
import { USE_CASES } from "@/lib/use-cases";

const uc = USE_CASES["screen-recording-bug-report"];
export const metadata = useCaseMetadata(uc);

export default function Page() {
  return <UseCasePage uc={uc} />;
}
