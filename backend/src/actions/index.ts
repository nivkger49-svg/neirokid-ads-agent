const disabledMessage = "Action executor disabled in report_only mode";

export async function changeBudget(): Promise<never> {
  throw new Error(disabledMessage);
}

export async function pauseAd(): Promise<never> {
  throw new Error(disabledMessage);
}

export async function pauseAdset(): Promise<never> {
  throw new Error(disabledMessage);
}

export async function pauseCampaign(): Promise<never> {
  throw new Error(disabledMessage);
}

export async function createCampaign(): Promise<never> {
  throw new Error(disabledMessage);
}
