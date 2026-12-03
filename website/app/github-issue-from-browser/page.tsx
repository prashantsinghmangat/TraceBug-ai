import { UseCasePage, useCaseMetadata } from "@/components/UseCasePage";
import { USE_CASES } from "@/lib/use-cases";

const uc = USE_CASES["github-issue-from-browser"];
export const metadata = useCaseMetadata(uc);

export default function Page() {
  return <UseCasePage uc={uc} />;
}
