import "@fontsource-variable/archivo";
import "./shell.css";
import { createRoot } from "react-dom/client";
import MessageDemo from "../src/MessageDemo";

createRoot(document.getElementById("root")!).render(<MessageDemo />);
