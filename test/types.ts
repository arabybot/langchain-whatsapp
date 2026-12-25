import { ArabyBotToolkit, phoneTool } from '../index.js';

const toolkit = new ArabyBotToolkit({ recipients: ['966501234567'], templates: ['order_shipped'], texts: false });
const names: string[] = toolkit.getTools().map(t => t.name);
new ArabyBotToolkit({ recipients: async (number: string) => number.startsWith('966') });
new ArabyBotToolkit({ recipients: 'any', key: 'abk_…', from: '201001234567' });
const answer: Promise<unknown> = phoneTool().invoke({ number: '01001234567', country: 'EG' });
// @ts-expect-error recipients is not optional
new ArabyBotToolkit({ key: 'abk_…' });
export { names, answer };
