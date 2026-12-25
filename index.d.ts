import { BaseToolkit, StructuredToolInterface } from '@langchain/core/tools';
import type { ArabyBot } from '@arabybot/sdk';

export interface ArabyBotToolkitOptions {
  /** Your ArabyBot send key (abk_…). Default: the ARABYBOT_SEND_KEY environment variable. */
  key?: string;
  /**
   * Who the agent may write to: phone numbers with their country codes, a function that gets the number as digits
   * and answers true or false, or 'any'.
   */
  recipients: string[] | ((number: string) => boolean | Promise<boolean>) | 'any';
  /** The only templates the agent may see and send. Default: every approved template. */
  templates?: string[];
  /** Whether the agent may write free texts inside the 24-hour window. Default: true. */
  texts?: boolean;
  /** The WhatsApp number to send from, when the account has more than one. */
  from?: string;
  /** A client you already made, instead of a key. */
  client?: ArabyBot;
}

/** WhatsApp tools for a LangChain agent, over the official WhatsApp Business API. */
export declare class ArabyBotToolkit extends BaseToolkit {
  constructor(options: ArabyBotToolkitOptions);
  tools: StructuredToolInterface[];
}

/** Only the phone number reader. Needs no key. */
export declare function phoneTool(): StructuredToolInterface;
