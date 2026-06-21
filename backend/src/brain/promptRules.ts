import type {
  AudienceHypothesis,
  CampaignPreflightCheck,
  CreativeIdeaRecommendation,
  CreativeIdeaRow,
  CreativeLaunchPreview,
  CreativeLaunchRequest,
  CreativePromptRule
} from "../types";

const defaultPain = "поведінка / концентрація дитини";
const defaultHook = "Батьки часто думають, що проблема в характері, але причина може бути в перевантаженні нервової системи.";
const defaultFormat = "expert_video";

export function buildCreativePromptRules(seed?: {
  pain?: string | null;
  hook?: string | null;
  format?: string | null;
}): CreativePromptRule[] {
  const pain = normalize(seed?.pain, defaultPain);
  const hook = normalize(seed?.hook, defaultHook);
  const format = normalize(seed?.format, defaultFormat);

  return [
    {
      promptType: "STORYTELLING",
      priority: 1,
      title: "История родителя: от боли к облегчению",
      structure: [
        "Хук через боль родителя",
        "Состояние до решения",
        "Открытие упражнений для нервной системы",
        "Простой механизм",
        "Небольшой ежедневный результат",
        "CTA на квиз"
      ],
      prompt: `Напиши украинский сценарий Meta-рекламы для NeiroKid в формате истории родителя. Боль: ${pain}. Хук: ${hook}. Формат: ${format}. Текст должен быть конкретным, простым и сфокусированным на 10-минутных нейроупражнениях в игре. Заверши CTA на короткий квиз.`,
      recommendedFor: "Новые видеоидеи и UGC-сценарии"
    },
    {
      promptType: "EXPERT_VIDEO",
      priority: 2,
      title: "Экспертное объяснение для родителей",
      structure: [
        "Вопрос, который останавливает скролл",
        "Объяснение простым языком",
        "Почему поведение может быть сигналом нервной системы",
        "Как помогают упражнения NeiroKid",
        "CTA на квиз"
      ],
      prompt: `Напиши украинский сценарий экспертного видео для NeiroKid. Начни с сильного вопроса вокруг темы: ${pain}. Используй хук: ${hook}. Объясни механизм без медицинских обещаний и пригласи родителей пройти квиз.`,
      recommendedFor: "Образовательные Reels, Stories и feed-видео"
    },
    {
      promptType: "DIRECT_OFFER",
      priority: 3,
      title: "Прямой оффер",
      structure: [
        "Понятное ежедневное действие",
        "Польза для родителя",
        "Безопасность и простота",
        "CTA на квиз"
      ],
      prompt: `Напиши короткий украинский direct-response текст для NeiroKid. Используй угол: ${pain}. Сделай акцент на 10 минутах в день, игровом формате и персональных упражнениях. Без хайпа; CTA — пройти короткий квиз.`,
      recommendedFor: "Primary text для launch preview и короткие варианты"
    },
    {
      promptType: "REFERENCE_ADAPTATION",
      priority: 4,
      title: "Адаптация успешного референса",
      structure: [
        "Сохранить структуру референса",
        "Заменить бренд и доказательства",
        "Сохранить эмоциональный триггер",
        "Полностью переписать",
        "CTA на квиз"
      ],
      prompt: `Адаптируй рекламу конкурента/референса в оригинальную рекламу NeiroKid. Сохрани только рабочую структуру и эмоциональный триггер. Замени бренд, оффер, доказательства, цены и детали услуги на контекст NeiroKid. Сильный угол NeiroKid: ${pain}.`,
      recommendedFor: "Идеи на основе референсов без копирования"
    }
  ];
}

export function buildAudienceHypotheses(seed?: {
  pain?: string | null;
  hook?: string | null;
  format?: string | null;
}): AudienceHypothesis[] {
  const pain = normalize(seed?.pain, defaultPain);
  const hook = normalize(seed?.hook, defaultHook);

  return [
    {
      name: "Прямая аудитория по боли родителей",
      type: "direct_interest",
      rationale: `Начать с родителей, которые узнают эту боль: ${pain}.`,
      targetingPrompt: "Родители детей 3-12, развитие ребенка, воспитание, эмоциональная регуляция, концентрация, подготовка к школе.",
      audienceSizeGuidance: "Ориентир 500K-2M, если доступно; ниже 100K слишком узко для первого теста."
    },
    {
      name: "Смежная аудитория по развитию ребенка",
      type: "adjacent_interest",
      rationale: `Использовать смежные интересы, если прямая аудитория слишком узкая. Хук: ${hook}`,
      targetingPrompt: "Монтессори, развитие речи, сенсорная интеграция, развивающие игры, обучающие приложения для детей, раннее развитие.",
      audienceSizeGuidance: "Тестировать отдельной гипотезой, не смешивать с прямой аудиторией по боли."
    },
    {
      name: "Широкий Advantage+ тест",
      type: "broad_advantage",
      rationale: "Дать Meta найти родителей, которые реагируют на креатив, когда уже есть сигналы кликов/покупок.",
      targetingPrompt: "Широкая родительская демография с Advantage+ audience; главный сигнал таргетинга — угол креатива.",
      audienceSizeGuidance: "Лучше работает при наличии кликов/покупок; запускать как контролируемый тест."
    },
    {
      name: "Теплый ретаргетинг",
      type: "retargeting",
      rationale: "Родителям, которые смотрели/кликали, нужно более ясное объяснение и CTA на квиз.",
      targetingPrompt: "Просмотры видео, посетители сайта, вовлеченные Instagram/Facebook пользователи, начавшие квиз без покупки.",
      audienceSizeGuidance: "Маленький размер допустим для ретаргетинга; не сравнивать напрямую с холодными тестами."
    }
  ];
}

export function buildNextCreativeIdeas(rows: {
  topPains: CreativeIdeaRow[];
  topHooks: CreativeIdeaRow[];
  topFormats: CreativeIdeaRow[];
}): CreativeIdeaRecommendation[] {
  const bestPain = rows.topPains[0]?.value ?? null;
  const bestHook = rows.topHooks[0]?.value ?? null;
  const bestFormat = rows.topFormats[0]?.value ?? null;
  const prompts = buildCreativePromptRules({ pain: bestPain, hook: bestHook, format: bestFormat }).slice(0, 3);
  const audiences = buildAudienceHypotheses({ pain: bestPain, hook: bestHook, format: bestFormat }).slice(0, 3);

  return prompts.map((prompt) => ({
    promptType: prompt.promptType,
    pain: bestPain,
    hook: bestHook,
    format: bestFormat,
    brief: prompt.prompt,
    audienceHypotheses: audiences
  }));
}

export function buildCampaignPreflightChecklist(
  plan: CreativeLaunchRequest,
  preview: Pick<CreativeLaunchPreview, "adsToCreate" | "adsetsToCreate" | "campaignsToCreate" | "safety" | "destinationUrl">
): CampaignPreflightCheck[] {
  const launchMode = plan.launchMode ?? "bid_cap";
  const expectedAds = plan.creatives.length * preview.adsetsToCreate;
  return [
    {
      id: "status_paused",
      label: "Все launch-сущности остаются PAUSED",
      status: plan.status === "PAUSED" && preview.safety.activeLaunchImpossible ? "pass" : "warn",
      detail: "Launcher preview запрещает ACTIVE и планирует только черновики в паузе."
    },
    {
      id: "no_existing_mutations",
      label: "Существующие Meta-сущности не изменяются",
      status: preview.safety.existingEntitiesUntouched ? "pass" : "warn",
      detail: "Preview может подготовить создание новых черновиков позже, но не должен менять существующие кампании, adsets, ads, бюджеты, пиксели или события."
    },
    {
      id: "copy_variant_scope",
      label: "Copy-варианты не умножают ads",
      status: preview.adsToCreate === expectedAds ? "pass" : "warn",
      detail:
        launchMode === "max_value"
          ? `Ожидаемое число ads = creatives * 1 adset = ${plan.creatives.length}. Carousel folder считается одним creative.`
          : `Ожидаемое число ads = creatives * bid caps = ${plan.creatives.length} * ${plan.bidCapsUsd.length}. Carousel folder считается одним creative.`
    },
    {
      id: "canonical_destination",
      label: "Destination URL канонический",
      status: preview.destinationUrl === "https://mamabezkriku.com/public/vash-profil/" ? "pass" : "warn",
      detail: "Канонический URL квиза/профиля делает атрибуцию и launch safety предсказуемыми."
    },
    {
      id: "first_test_size",
      label: "Размер первого теста контролируемый",
      status: preview.adsToCreate <= 20 && preview.adsetsToCreate <= 10 && preview.campaignsToCreate === 1 ? "pass" : "warn",
      detail: "Маленькие тесты проще интерпретировать до масштабирования креативов или аудиторий."
    },
    {
      id: "creative_mapping_ready",
      label: "Creative mapping можно записать после draft creation",
      status: "pass",
      detail:
        launchMode === "max_value"
          ? "Каждый planned ad хранит creativeName, filename, launch mode и UTM content, нужные для creative_meta_mapping."
          : "Каждый planned ad хранит creativeName, filename, bid cap и UTM content, нужные для creative_meta_mapping."
    }
  ];
}

function normalize(value: string | null | undefined, fallback: string): string {
  return value?.trim() || fallback;
}
