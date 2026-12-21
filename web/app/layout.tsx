import "@fontsource-variable/inter";
import "./style.css";
import "./access.css";
import "./workspace.css";
import "./opportunities.css";

export const metadata = { title: "Fieldwork · Job search and applications" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body>{children}</body></html>;
}
