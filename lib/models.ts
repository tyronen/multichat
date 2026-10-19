// Curated OpenRouter models, sorted by published uncached input price.
// USD per million input tokens; catalogue checked 2026-10-19.
// The server independently checks live pricing before each paid request.
// Keep OpenRouter's leading '~' on family aliases so they track the latest model.
export const MODELS = [
  {id:'~z-ai/glm-latest', name:'GLM Latest', provider:'Z.ai', description:'Latest GLM model', inputPricePerMillion:0.053, maxOutput:8192, context:1048576},
  {id:'meta/muse-spark-1.3-contributor', name:'Muse Spark 1.3 Contributor', provider:'Meta', description:'Cost-efficient multimodal reasoning', inputPricePerMillion:0.1, maxOutput:8192, context:1048576},
  {id:'~deepseek/deepseek-pro-latest', name:'DeepSeek Pro Latest', provider:'DeepSeek', description:'Latest DeepSeek Pro model', inputPricePerMillion:0.1307, maxOutput:8192, context:1048576},
  {id:'moonshotai/kimi-k3', name:'Kimi K3', provider:'MoonshotAI', description:'Multimodal reasoning and knowledge work', inputPricePerMillion:0.239, maxOutput:8192, context:1048576},
  {id:'xiaomi/mimo-v2.6-pro', name:'MiMo v2.6 Pro', provider:'Xiaomi', description:'Latest MiMo Pro version', inputPricePerMillion:0.435, maxOutput:8192, context:1050000},
  {id:'google/gemini-3.8-flash', name:'Gemini 3.8 Flash', provider:'Google', description:'Fast reasoning and software engineering', inputPricePerMillion:0.825, maxOutput:8192, context:1048576},
  {id:'qwen/qwen3.8-max-0902', name:'Qwen 3.8 Max 0902', provider:'Qwen', description:'September 2 snapshot of Qwen 3.8 Max', inputPricePerMillion:2, maxOutput:8192, context:1000000},
  {id:'~anthropic/claude-sonnet-latest', name:'Claude Sonnet Latest', provider:'Anthropic', description:'Latest Claude Sonnet model', inputPricePerMillion:2, maxOutput:8192, context:1000000},
  {id:'google/gemini-4-argon', name:'Gemini 4 Argon', provider:'Google', description:'Flagship reasoning and software engineering', inputPricePerMillion:2, maxOutput:8192, context:1048576},
] as const;
export const DEFAULT_MODEL = MODELS[0].id;
export function modelFor(id:string) { return MODELS.find(m=>m.id===id); }
