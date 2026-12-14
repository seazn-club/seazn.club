// The page is a gate and then a Suspense boundary over its body (P1 group 2, #36). The wiring tests beside this read the
// body's tree, so this calls the page as they did and then its body, refusing a page that is no longer that shape.
import { Suspense, type JSX, type ReactElement } from "react";
import DivisionPage from "../page";

export default async function divisionPageTree(props: Parameters<typeof DivisionPage>[0]): Promise<JSX.Element> {
  const shell = await DivisionPage(props);
  if (shell.type !== Suspense) throw new Error("the division page is no longer a Suspense boundary over its body");
  const body = (shell.props as { children: ReactElement }).children;
  return (body.type as (p: unknown) => Promise<JSX.Element>)(body.props);
}
