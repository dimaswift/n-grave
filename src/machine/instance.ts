import { MachineController } from "./controller";
export const controller = new MachineController();
// Development hot reload must release the previous transport instead of leaving an orphan stream.
if (import.meta.hot)
  import.meta.hot.dispose(() => {
    void controller.disconnect();
  });
