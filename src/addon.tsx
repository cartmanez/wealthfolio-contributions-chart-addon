import React, { useEffect, useMemo, useState } from 'react';
import type { AddonContext } from '@wealthfolio/addon-sdk';
import {
  Card,
  CardContent,
  CardHeader,
  CardTitle,
  Button,
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@wealthfolio/ui';
import {
  ResponsiveContainer,
  ComposedChart,
  Area,
  Bar,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
} from 'recharts';
import {
  format,
  parseISO,
  startOfDay,
  endOfDay,
  endOfMonth,
  endOfYear,
  subDays,
  subMonths,
  subYears,
  startOfYear,
  startOfMonth,
  eachMonthOfInterval,
  eachYearOfInterval,
  addDays,
  addMonths,
  addYears,
  differenceInDays,
  isWithinInterval,
  min as minDate,
  max as maxDate,
} from 'date-fns';
import { Check, ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';

type PeriodPreset =
  | '1D'
  | '1W'
  | '1M'
  | '3M'
  | '6M'
  | 'YTD'
  | '1Y'
  | '5Y'
  | 'ALL'
  | 'CUSTOM';
type Granularity = 'MONTHLY' | 'ANNUAL';

interface ActivityItem {
  id: string;
  accountId: string;
  activityType: string;
  activityTypeOverride?: string | null;
  activityDate?: string | Date;
  date?: string | Date;
  quantity?: string | number | null;
  unitPrice?: string | number | null;
  amount?: string | number | null;
  currency?: string;
}

interface AccountItem {
  id: string;
  name: string;
  group?: string;
  currency?: string;
  isActive?: boolean;
}

interface ContributionEvent {
  accountId: string;
  date: Date;
  currency: string;
  type: 'DEPOSIT' | 'WITHDRAWAL';
  amount: number;
  signed: number;
}

interface ChartBucket {
  key: string;
  label: string;
  deposits: number;
  withdrawals: number;
  net: number;
  cumulative: number;
  accountValue: number | null;
  accountNets: Record<string, number>;
}

type AccountValuation = Awaited<
  ReturnType<AddonContext['api']['portfolio']['getHistoricalValuations']>
>[number];

function getAccountChartColor(index: number): string {
  const chartColors = [
    'var(--chart-1)',
    'var(--chart-2)',
    'var(--chart-4)',
    'var(--chart-5)',
    'var(--chart-6)',
    'var(--chart-7)',
  ];
  return chartColors[index] ?? `hsl(${(index * 137.508) % 360} 65% 52%)`;
}

const PRESETS: PeriodPreset[] = [
  '1D',
  '1W',
  '1M',
  '3M',
  '6M',
  'YTD',
  '1Y',
  '5Y',
  'ALL',
  'CUSTOM',
];
const ACCOUNT_FILTER_STORAGE_KEY = 'contributions-chart.selected-account';
const PERIOD_FILTER_STORAGE_KEY = 'contributions-chart.selected-period';
const ACCOUNT_GROUP_FILTER_PREFIX = 'GROUP:';
const ACCOUNT_MULTI_FILTER_PREFIX = 'ACCOUNTS:';

function getAccountGroupFilterValue(groupName: string): string {
  return `${ACCOUNT_GROUP_FILTER_PREFIX}${encodeURIComponent(groupName)}`;
}

function getAccountGroupFromFilterValue(value: string): string | null {
  if (!value.startsWith(ACCOUNT_GROUP_FILTER_PREFIX)) return null;

  try {
    return decodeURIComponent(value.slice(ACCOUNT_GROUP_FILTER_PREFIX.length));
  } catch {
    return null;
  }
}

function getAccountMultiFilterValue(accountIds: string[]): string {
  return `${ACCOUNT_MULTI_FILTER_PREFIX}${encodeURIComponent(
    JSON.stringify(accountIds),
  )}`;
}

function getAccountIdsFromFilterValue(value: string): string[] | null {
  if (!value.startsWith(ACCOUNT_MULTI_FILTER_PREFIX)) return null;

  try {
    const parsed: unknown = JSON.parse(
      decodeURIComponent(value.slice(ACCOUNT_MULTI_FILTER_PREFIX.length)),
    );
    return Array.isArray(parsed)
      ? parsed.filter((accountId): accountId is string => typeof accountId === 'string')
      : [];
  } catch {
    return [];
  }
}
interface SavedPeriodSelection {
  preset: PeriodPreset;
  anchorDate: string;
  customStart: string;
  customEnd: string;
}

function isSavedPeriodSelection(value: unknown): value is SavedPeriodSelection {
  if (typeof value !== 'object' || value === null) return false;

  const saved = value as Record<string, unknown>;
  const isDate = (date: unknown) =>
    typeof date === 'string' &&
    /^\d{4}-\d{2}-\d{2}$/.test(date) &&
    !Number.isNaN(parseISO(date).getTime());

  return (
    typeof saved.preset === 'string' &&
    PRESETS.some((preset) => preset === saved.preset) &&
    typeof saved.anchorDate === 'string' &&
    !Number.isNaN(Date.parse(saved.anchorDate)) &&
    isDate(saved.customStart) &&
    isDate(saved.customEnd)
  );
}

function getAxisTicks(values: number[], includeZero = true): number[] {
  if (values.length === 0) return [-1, 1];

  let minimum = includeZero ? Math.min(0, ...values) : Math.min(...values);
  let maximum = includeZero ? Math.max(0, ...values) : Math.max(...values);

  if (minimum === maximum) {
    const padding = Math.abs(minimum) * 0.05 || 1;
    minimum -= padding;
    maximum += padding;
  }

  const intervalCount = 5;
  return Array.from(
    { length: intervalCount + 1 },
    (_, index) => minimum + ((maximum - minimum) * index) / intervalCount,
  );
}

function getActivityValue(activity: ActivityItem): number {
  const amount = Number(activity.amount);
  if (
    activity.amount !== null &&
    activity.amount !== undefined &&
    activity.amount !== '' &&
    Number.isFinite(amount)
  ) {
    return Math.abs(amount);
  }

  const quantity = Number(activity.quantity ?? 0);
  const price = Number(activity.unitPrice ?? 1);
  const value = quantity * price;
  return Number.isFinite(value) ? Math.abs(value) : 0;
}

function getActivityDate(activity: ActivityItem): Date | null {
  const value = activity.activityDate ?? activity.date;
  if (!value) return null;

  const date = value instanceof Date ? value : parseISO(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function ContributionsPage({ ctx }: { ctx: AddonContext }) {
  const [activities, setActivities] = useState<ActivityItem[]>([]);
  const [accounts, setAccounts] = useState<AccountItem[]>([]);
  const [accountValuations, setAccountValuations] = useState<AccountValuation[]>(
    [],
  );
  const [baseCurrency, setBaseCurrency] = useState('USD');
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [accountValueLoading, setAccountValueLoading] = useState(false);
  const [accountValueError, setAccountValueError] = useState<string | null>(
    null,
  );
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [accountFilterReady, setAccountFilterReady] = useState(false);
  const [canPersistAccountFilter, setCanPersistAccountFilter] = useState(false);
  const [accountFilterError, setAccountFilterError] = useState<string | null>(
    null,
  );
  const [periodSelectionReady, setPeriodSelectionReady] = useState(false);
  const [canPersistPeriodSelection, setCanPersistPeriodSelection] =
    useState(false);
  const [periodSelectionError, setPeriodSelectionError] = useState<
    string | null
  >(null);

  const [selectedAccount, setSelectedAccount] = useState('ALL');
  const [accountFilterOpen, setAccountFilterOpen] = useState(false);
  const [granularity, setGranularity] = useState<Granularity>('MONTHLY');
  const [showCumulative, setShowCumulative] = useState(true);
  const [showAccountValue, setShowAccountValue] = useState(true);
  const [showAccountBreakdown, setShowAccountBreakdown] = useState(false);
  const [preset, setPreset] = useState<PeriodPreset>('1Y');
  const [anchorDate, setAnchorDate] = useState(() => new Date());
  const today = startOfDay(new Date());
  const todayString = format(today, 'yyyy-MM-dd');
  const [customStart, setCustomStart] = useState(() =>
    format(subYears(new Date(), 1), 'yyyy-MM-dd'),
  );
  const [customEnd, setCustomEnd] = useState(() =>
    format(new Date(), 'yyyy-MM-dd'),
  );
  const accountGroups = useMemo(() => {
    const groups = new Map<string, AccountItem[]>();
    for (const account of accounts) {
      const groupName = account.group?.trim() || 'Ungrouped';
      const groupAccounts = groups.get(groupName) ?? [];
      groupAccounts.push(account);
      groups.set(groupName, groupAccounts);
    }
    return Array.from(groups, ([name, groupAccounts]) => ({
      name,
      accounts: groupAccounts,
    }));
  }, [accounts]);
  const selectedAccountGroup = getAccountGroupFromFilterValue(selectedAccount);
  const selectedAccountIds = useMemo(
    () => getAccountIdsFromFilterValue(selectedAccount),
    [selectedAccount],
  );
  const selectedAccountIdSet = useMemo(() => {
    if (selectedAccountIds) return new Set(selectedAccountIds);
    if (
      selectedAccount !== 'ALL' &&
      selectedAccountGroup === null
    ) {
      return new Set([selectedAccount]);
    }
    return new Set<string>();
  }, [selectedAccount, selectedAccountGroup, selectedAccountIds]);
  const selectedAccountName =
    selectedAccount === 'ALL'
      ? 'All accounts'
      : selectedAccountGroup
        ? selectedAccountGroup
        : selectedAccountIds
          ? selectedAccountIds.length === 1
            ? accounts.find((account) => account.id === selectedAccountIds[0])
                ?.name ?? 'Select accounts'
            : `${selectedAccountIds.length} accounts selected`
          : accounts.find((account) => account.id === selectedAccount)?.name ??
            'Select accounts';

  const selectAccountGroup = (groupName: string) => {
    setSelectedAccount(getAccountGroupFilterValue(groupName));
    setAccountFilterOpen(false);
  };

  const toggleAccount = (accountId: string) => {
    const nextAccountIds = selectedAccountIdSet.has(accountId)
      ? [...selectedAccountIdSet].filter((id) => id !== accountId)
      : [...selectedAccountIdSet, accountId];
    setSelectedAccount(
      nextAccountIds.length > 0
        ? getAccountMultiFilterValue(nextAccountIds)
        : 'ALL',
    );
  };

  useEffect(() => {
    let mounted = true;

    ctx.api.storage
      .get(ACCOUNT_FILTER_STORAGE_KEY)
      .then((savedAccount: string | null) => {
        if (!mounted) return;
        setSelectedAccount(savedAccount || 'ALL');
        setCanPersistAccountFilter(true);
        setAccountFilterReady(true);
        setAccountFilterError(null);
      })
      .catch((error: unknown) => {
        if (!mounted) return;
        setSelectedAccount('ALL');
        setAccountFilterReady(true);
        setAccountFilterError(
          error instanceof Error
            ? error.message
            : 'Unable to load the saved account selection.',
        );
      });

    return () => {
      mounted = false;
    };
  }, [ctx]);

  useEffect(() => {
    if (!accountFilterReady || !canPersistAccountFilter) return;

    let mounted = true;
    ctx.api.storage
      .set(ACCOUNT_FILTER_STORAGE_KEY, selectedAccount)
      .then(() => {
        if (mounted) setAccountFilterError(null);
      })
      .catch((error: unknown) => {
        if (mounted) {
          setAccountFilterError(
            error instanceof Error
              ? error.message
              : 'Unable to save the account selection.',
          );
        }
      });

    return () => {
      mounted = false;
    };
  }, [ctx, accountFilterReady, canPersistAccountFilter, selectedAccount]);

  useEffect(() => {
    let mounted = true;

    ctx.api.storage
      .get(PERIOD_FILTER_STORAGE_KEY)
      .then((savedPeriod: string | null) => {
        if (!mounted) return;
        if (savedPeriod) {
          const parsed: unknown = JSON.parse(savedPeriod);
          if (!isSavedPeriodSelection(parsed)) {
            throw new Error('The saved chart period has an invalid format.');
          }
          setPreset(parsed.preset);
          setAnchorDate(minDate([new Date(parsed.anchorDate), new Date()]));
          setCustomStart(
            parsed.customStart > todayString ? todayString : parsed.customStart,
          );
          setCustomEnd(
            parsed.customEnd > todayString ? todayString : parsed.customEnd,
          );
        }
        setCanPersistPeriodSelection(true);
        setPeriodSelectionReady(true);
        setPeriodSelectionError(null);
      })
      .catch((error: unknown) => {
        if (!mounted) return;
        setCanPersistPeriodSelection(true);
        setPeriodSelectionReady(true);
        setPeriodSelectionError(
          error instanceof Error
            ? error.message
            : 'Unable to load the saved chart period.',
        );
      });

    return () => {
      mounted = false;
    };
  }, [ctx]);

  useEffect(() => {
    if (!periodSelectionReady || !canPersistPeriodSelection) return;

    let mounted = true;
    const savedPeriod: SavedPeriodSelection = {
      preset,
      anchorDate: anchorDate.toISOString(),
      customStart,
      customEnd,
    };
    ctx.api.storage
      .set(PERIOD_FILTER_STORAGE_KEY, JSON.stringify(savedPeriod))
      .then(() => {
        if (mounted) setPeriodSelectionError(null);
      })
      .catch((error: unknown) => {
        if (mounted) {
          setPeriodSelectionError(
            error instanceof Error
              ? error.message
              : 'Unable to save the chart period.',
          );
        }
      });

    return () => {
      mounted = false;
    };
  }, [
    ctx,
    periodSelectionReady,
    canPersistPeriodSelection,
    preset,
    anchorDate,
    customStart,
    customEnd,
  ]);

  useEffect(() => {
    const selectedGroup = getAccountGroupFromFilterValue(selectedAccount);
    const savedAccountIds = getAccountIdsFromFilterValue(selectedAccount);
    const validAccountIds = new Set(accounts.map((account) => account.id));
    if (
      loading ||
      selectedAccount === 'ALL' ||
      (savedAccountIds === null &&
        accounts.some((account) => account.id === selectedAccount)) ||
      (selectedGroup !== null &&
        accountGroups.some((group) => group.name === selectedGroup))
    ) {
      return;
    }

    if (savedAccountIds !== null) {
      const validIds = savedAccountIds.filter((id) => validAccountIds.has(id));
      if (validIds.length > 0) {
        if (validIds.length !== savedAccountIds.length) {
          setSelectedAccount(getAccountMultiFilterValue(validIds));
        }
        return;
      }
    }

    setSelectedAccount('ALL');
  }, [accountGroups, accounts, loading, selectedAccount]);

  useEffect(() => {
    let mounted = true;

    async function load() {
      setLoading(true);
      setLoadError(null);
      setSettingsError(null);
      try {
        const [allActivities, allAccounts] = await Promise.all([
          ctx.api.activities.getAll(),
          ctx.api.accounts.getAll(),
        ]);
        if (!mounted) return;

        setActivities(Array.isArray(allActivities) ? allActivities : []);
        setAccounts(Array.isArray(allAccounts) ? allAccounts : []);

        try {
          const settings = await ctx.api.settings.get();
          if (mounted && settings?.baseCurrency) {
            setBaseCurrency(settings.baseCurrency);
          }
        } catch (error) {
          if (mounted) {
            setSettingsError(
              error instanceof Error
                ? error.message
                : 'Unable to load base currency settings.',
            );
          }
        }
      } catch (error) {
        if (!mounted) return;
        setLoadError(
          error instanceof Error
            ? error.message
            : 'Unable to load contribution data.',
        );
      } finally {
        if (mounted) setLoading(false);
      }
    }

    void load();
    return () => {
      mounted = false;
    };
  }, [ctx]);

  useEffect(() => {
    if (accounts.length === 0) {
      setAccountValuations([]);
      setAccountValueLoading(false);
      setAccountValueError(null);
      return;
    }

    let mounted = true;
    setAccountValuations([]);
    setAccountValueLoading(true);
    setAccountValueError(null);
    Promise.all([
      Promise.all(
        accounts.map((account) =>
          ctx.api.portfolio.getHistoricalValuations(account.id),
        ),
      ),
      ctx.api.portfolio.getLatestValuations(
        accounts.map((account) => account.id),
      ),
    ])
      .then(([accountHistories, latestValuations]) => {
        if (mounted) {
          const valuationsByDate = new Map<string, AccountValuation>();
          for (const valuation of accountHistories.flat()) {
            valuationsByDate.set(
              `${valuation.accountId}:${valuation.valuationDate}`,
              valuation,
            );
          }
          for (const valuation of latestValuations) {
            valuationsByDate.set(
              `${valuation.accountId}:${valuation.valuationDate}`,
              valuation,
            );
          }
          setAccountValuations(Array.from(valuationsByDate.values()));
        }
      })
      .catch((error: unknown) => {
        if (!mounted) return;
        setAccountValueError(
          error instanceof Error
            ? error.message
            : 'Unable to load account value history.',
        );
      })
      .finally(() => {
        if (mounted) setAccountValueLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [ctx, accounts]);

  const chartAccountIds = useMemo(() => {
    if (selectedAccount === 'ALL') {
      return accounts.map((account) => account.id);
    }
    if (selectedAccountGroup !== null) {
      return (
        accountGroups
          .find((group) => group.name === selectedAccountGroup)
          ?.accounts.map((account) => account.id) ?? []
      );
    }
    return Array.from(selectedAccountIdSet);
  }, [
    accounts,
    accountGroups,
    selectedAccount,
    selectedAccountGroup,
    selectedAccountIdSet,
  ]);

  const rawContributionEvents = useMemo<ContributionEvent[]>(() => {
    const selectedGroup = getAccountGroupFromFilterValue(selectedAccount);
    const selectedGroupAccountIds = selectedGroup
      ? new Set(
          accountGroups
            .find((group) => group.name === selectedGroup)
            ?.accounts.map((account) => account.id) ?? [],
        )
      : null;

    return activities
      .filter((activity) => {
        const type = (
          activity.activityTypeOverride ?? activity.activityType ?? ''
        ).toUpperCase();
        const accountMatches =
          selectedAccount === 'ALL' ||
          (selectedGroupAccountIds !== null
            ? selectedGroupAccountIds.has(activity.accountId)
            : selectedAccountIdSet.has(activity.accountId));
        return (
          (type === 'DEPOSIT' || type === 'WITHDRAWAL') &&
          accountMatches &&
          getActivityDate(activity) !== null
        );
      })
      .map((activity) => {
        const type = (
          activity.activityTypeOverride ?? activity.activityType
        ).toUpperCase() as
          | 'DEPOSIT'
          | 'WITHDRAWAL';
        const amount = getActivityValue(activity);
        const date = getActivityDate(activity);
        if (!date) return null;
        return {
          accountId: activity.accountId,
          date,
          currency:
            activity.currency?.trim() ||
            accounts.find((account) => account.id === activity.accountId)
              ?.currency ||
            '',
          type,
          amount,
          signed: type === 'DEPOSIT' ? amount : -amount,
        };
      })
      .filter((event): event is ContributionEvent => event !== null)
      .sort((a, b) => a.date.getTime() - b.date.getTime());
  }, [
    activities,
    accountGroups,
    selectedAccount,
    selectedAccountIdSet,
    accounts,
    baseCurrency,
  ]);
  const [contributionEvents, setContributionEvents] = useState<
    ContributionEvent[]
  >([]);
  const [currencyConversionLoading, setCurrencyConversionLoading] =
    useState(false);
  const [currencyConversionError, setCurrencyConversionError] = useState<
    string | null
  >(null);
  const [unconvertedEventCount, setUnconvertedEventCount] = useState(0);

  useEffect(() => {
    let mounted = true;

    if (rawContributionEvents.length === 0) {
      setContributionEvents([]);
      setCurrencyConversionLoading(false);
      setCurrencyConversionError(null);
      setUnconvertedEventCount(0);
      return () => {
        mounted = false;
      };
    }

    setCurrencyConversionLoading(true);
    setCurrencyConversionError(null);
    setUnconvertedEventCount(0);

    const requests = Array.from(
      new Map(
        rawContributionEvents
          .filter(
            (event) =>
              event.currency !== '' &&
              event.currency.toUpperCase() !== baseCurrency.toUpperCase(),
          )
          .map((event) => {
            const date = format(event.date, 'yyyy-MM-dd');
            const key = `${event.currency.toUpperCase()}:${date}`;
            return [
              key,
              {
                fromCurrency: event.currency,
                toCurrency: baseCurrency,
                date,
              },
            ] as const;
          }),
      ).values(),
    );

    const ratesPromise =
      requests.length > 0
        ? ctx.api.exchangeRates.getRatesForDates(requests)
        : Promise.resolve([]);

    ratesPromise
      .then((results) => {
        if (!mounted) return;

        const ratesByRequest = new Map(
          results.map((result) => [
            `${result.fromCurrency.toUpperCase()}:${result.date}`,
            result.rate,
          ]),
        );
        let unconvertedCount = 0;
        const convertedEvents = rawContributionEvents.flatMap((event) => {
          if (event.currency.toUpperCase() === baseCurrency.toUpperCase()) {
            return [event];
          }

          const date = format(event.date, 'yyyy-MM-dd');
          const rate = ratesByRequest.get(
            `${event.currency.toUpperCase()}:${date}`,
          );
          if (
            rate === null ||
            rate === undefined ||
            !Number.isFinite(rate) ||
            rate <= 0
          ) {
            unconvertedCount += 1;
            return [];
          }

          const amount = event.amount * rate;
          return [
            {
              ...event,
              amount,
              signed: event.signed * rate,
              currency: baseCurrency,
            },
          ];
        });

        setContributionEvents(convertedEvents);
        setUnconvertedEventCount(unconvertedCount);
        setCurrencyConversionLoading(false);
      })
      .catch((error: unknown) => {
        if (!mounted) return;
        setContributionEvents([]);
        setCurrencyConversionError(
          error instanceof Error
            ? error.message
            : 'Unable to load currency exchange rates.',
        );
        setCurrencyConversionLoading(false);
      });

    return () => {
      mounted = false;
    };
  }, [ctx, rawContributionEvents, baseCurrency]);
  const accountBreakdownActive =
    showAccountBreakdown && chartAccountIds.length > 1;

  const { startDate, endDate } = useMemo(() => {
    const end = endOfDay(anchorDate);
    if (preset === 'CUSTOM') {
      const parsedStart = customStart ? parseISO(customStart) : new Date(NaN);
      const parsedEnd = customEnd ? parseISO(customEnd) : new Date(NaN);
      const firstDate = Number.isNaN(parsedStart.getTime())
        ? startOfDay(subYears(end, 1))
        : startOfDay(parsedStart);
      const lastDate = Number.isNaN(parsedEnd.getTime())
        ? startOfDay(end)
        : startOfDay(parsedEnd);
      const rangeStart = firstDate <= lastDate ? firstDate : lastDate;
      const rangeLastDate = firstDate <= lastDate ? lastDate : firstDate;
      return { startDate: rangeStart, endDate: endOfDay(rangeLastDate) };
    }

    switch (preset) {
      case '1D':
        return { startDate: startOfDay(anchorDate), endDate: end };
      case '1W':
        return { startDate: startOfDay(subDays(anchorDate, 7)), endDate: end };
      case '1M':
        return {
          startDate: startOfDay(subMonths(anchorDate, 1)),
          endDate: end,
        };
      case '3M':
        return {
          startDate: startOfDay(subMonths(anchorDate, 3)),
          endDate: end,
        };
      case '6M':
        return {
          startDate: startOfDay(subMonths(anchorDate, 6)),
          endDate: end,
        };
      case 'YTD':
        return { startDate: startOfYear(anchorDate), endDate: end };
      case '1Y':
        return {
          startDate: startOfDay(subYears(anchorDate, 1)),
          endDate: end,
        };
      case '5Y':
        return {
          startDate: startOfDay(subYears(anchorDate, 5)),
          endDate: end,
        };
      case 'ALL':
      default: {
        const selectedAccountIdSet = new Set(chartAccountIds);
        const valuationDates = accountValuations
          .filter((valuation) => selectedAccountIdSet.has(valuation.accountId))
          .map((valuation) => parseISO(valuation.valuationDate))
          .filter((date) => !Number.isNaN(date.getTime()));
        const allDates = [
          ...contributionEvents.map((event) => event.date),
          ...valuationDates,
        ];
        if (allDates.length === 0) {
          return { startDate: startOfYear(anchorDate), endDate: end };
        }
        const earliest = minDate(allDates);
        const latest = maxDate([
          ...allDates,
          anchorDate,
        ]);
        return {
          startDate: startOfDay(earliest),
          endDate: endOfDay(latest),
        };
      }
    }
  }, [
    preset,
    anchorDate,
    customStart,
    customEnd,
    contributionEvents,
    accountValuations,
    chartAccountIds,
  ]);

  const handleStep = (direction: -1 | 1) => {
    if (preset === 'ALL') return;
    if (preset === 'CUSTOM') {
      const span = Math.max(1, differenceInDays(endDate, startDate) + 1);
      let nextStart = addDays(startDate, direction * span);
      let nextEnd = addDays(endDate, direction * span);
      if (direction > 0 && nextEnd > endOfDay(today)) {
        nextEnd = today;
        nextStart = addDays(nextEnd, -(span - 1));
      }
      setCustomStart(format(nextStart, 'yyyy-MM-dd'));
      setCustomEnd(format(nextEnd, 'yyyy-MM-dd'));
      return;
    }

    setAnchorDate((previous) => {
      let next: Date;
      switch (preset) {
        case '1D':
          next = addDays(previous, direction);
          break;
        case '1W':
          next = addDays(previous, direction * 7);
          break;
        case '1M':
          next = addMonths(previous, direction);
          break;
        case '3M':
          next = addMonths(previous, direction * 3);
          break;
        case '6M':
          next = addMonths(previous, direction * 6);
          break;
        case 'YTD':
        case '1Y':
          next = addYears(previous, direction);
          break;
        case '5Y':
          next = addYears(previous, direction * 5);
          break;
        default:
          return previous;
      }
      return direction > 0 ? minDate([next, new Date()]) : next;
    });
  };

  const canStepForward =
    preset !== 'ALL' &&
    (preset === 'CUSTOM'
      ? endDate < endOfDay(today)
      : startOfDay(anchorDate) < today);

  const chartData = useMemo<ChartBucket[]>(() => {
    if (startDate > endDate) return [];

    let runningCumulative = 0;
    for (const event of contributionEvents) {
      if (event.date < startDate) runningCumulative += event.signed;
    }

    const inRange = contributionEvents.filter((event) =>
      isWithinInterval(event.date, { start: startDate, end: endDate }),
    );
    const buckets = new Map<string, ChartBucket>();

    if (granularity === 'ANNUAL') {
      for (const year of eachYearOfInterval({
        start: startDate,
        end: endDate,
      })) {
        const key = format(year, 'yyyy');
        buckets.set(key, {
          key,
          label: key,
          deposits: 0,
          withdrawals: 0,
          net: 0,
          cumulative: 0,
          accountValue: null,
          accountNets: {},
        });
      }
    } else {
      for (const month of eachMonthOfInterval({
        start: startOfMonth(startDate),
        end: startOfMonth(endDate),
      })) {
        const key = format(month, 'yyyy-MM');
        buckets.set(key, {
          key,
          label: format(month, 'MMM yyyy'),
          deposits: 0,
          withdrawals: 0,
          net: 0,
          cumulative: 0,
          accountValue: null,
          accountNets: {},
        });
      }
    }

    for (const event of inRange) {
      const key = format(
        event.date,
        granularity === 'ANNUAL' ? 'yyyy' : 'yyyy-MM',
      );
      const bucket = buckets.get(key);
      if (!bucket) continue;
      if (event.type === 'DEPOSIT') bucket.deposits += event.amount;
      else bucket.withdrawals += event.amount;
      bucket.net += event.signed;
      bucket.accountNets[event.accountId] =
        (bucket.accountNets[event.accountId] ?? 0) + event.signed;
    }

    const selectedAccountIdSet = new Set(chartAccountIds);
    const valuationsByAccount = new Map<string, AccountValuation[]>();
    for (const valuation of accountValuations) {
      if (!selectedAccountIdSet.has(valuation.accountId)) continue;
      const history = valuationsByAccount.get(valuation.accountId) ?? [];
      history.push(valuation);
      valuationsByAccount.set(valuation.accountId, history);
    }
    for (const history of valuationsByAccount.values()) {
      history.sort(
        (a, b) =>
          parseISO(a.valuationDate).getTime() -
          parseISO(b.valuationDate).getTime(),
      );
    }

    const valuationIndexes = new Map<string, number>();
    const orderedBuckets = Array.from(buckets.values());
    for (const bucket of orderedBuckets) {
      runningCumulative += bucket.net;
      bucket.cumulative = runningCumulative;

      const bucketStart =
        granularity === 'ANNUAL'
          ? parseISO(`${bucket.key}-01-01`)
          : parseISO(`${bucket.key}-01`);
      const bucketEnd = minDate([
        granularity === 'ANNUAL'
          ? endOfYear(bucketStart)
          : endOfMonth(bucketStart),
        endDate,
      ]);
      let totalValue = 0;
      let hasAccountValue = false;

      for (const accountId of chartAccountIds) {
        const history = valuationsByAccount.get(accountId);
        if (!history || history.length === 0) {
          continue;
        }

        let index = valuationIndexes.get(accountId) ?? 0;
        while (
          index < history.length &&
          parseISO(history[index].valuationDate) <= bucketEnd
        ) {
          index += 1;
        }
        valuationIndexes.set(accountId, index);
        if (index === 0) continue;

        totalValue += history[index - 1].totalValueBase;
        hasAccountValue = true;
      }

      bucket.accountValue = hasAccountValue ? totalValue : null;
    }

    return orderedBuckets;
  }, [
    accountValuations,
    chartAccountIds,
    contributionEvents,
    startDate,
    endDate,
    granularity,
  ]);

  const summary = useMemo(() => {
    const deposits = chartData.reduce((total, bucket) => total + bucket.deposits, 0);
    const withdrawals = chartData.reduce(
      (total, bucket) => total + bucket.withdrawals,
      0,
    );
    return {
      deposits,
      withdrawals,
      net: deposits - withdrawals,
      cumulative:
        chartData.length > 0
          ? chartData[chartData.length - 1].cumulative
          : 0,
    };
  }, [chartData]);

  const barYAxisTicks = useMemo(
    () =>
      getAxisTicks(
        chartData.flatMap((bucket) => {
          if (!accountBreakdownActive) return [bucket.net];
          const values = Object.values(bucket.accountNets);
          return [
            values.reduce(
              (total, value) => total + Math.max(0, value),
              0,
            ),
            values.reduce(
              (total, value) => total + Math.min(0, value),
              0,
            ),
          ];
        }),
      ),
    [accountBreakdownActive, chartData],
  );
  const overlayYAxisTicks = useMemo(() => {
    const values: number[] = [];
    if (showCumulative) {
      values.push(...chartData.map((bucket) => bucket.cumulative));
    }
    if (showAccountValue) {
      values.push(
        ...chartData.flatMap((bucket) =>
          bucket.accountValue === null ? [] : [bucket.accountValue],
        ),
      );
    }
    return getAxisTicks(values);
  }, [chartData, showAccountValue, showCumulative]);
  const accountsWithValuationHistory = useMemo(
    () =>
      new Set(
        accountValuations
          .filter((valuation) => chartAccountIds.includes(valuation.accountId))
          .map((valuation) => valuation.accountId),
      ).size,
    [accountValuations, chartAccountIds],
  );
  const barYAxisDomain: [number, number] = [
    barYAxisTicks[0],
    barYAxisTicks[barYAxisTicks.length - 1],
  ];
  const overlayYAxisDomain: [number, number] = [
    overlayYAxisTicks[0],
    overlayYAxisTicks[overlayYAxisTicks.length - 1],
  ];
  const formatCurrency = (value: number, detailed = false) =>
    new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: baseCurrency,
      maximumFractionDigits: detailed ? 2 : 0,
      ...(detailed ? { minimumFractionDigits: 2 } : {}),
    }).format(
      Math.abs(value) < (detailed ? 0.005 : 0.5) ? 0 : value,
    );
  const formatAxisCurrency = (value: number) =>
    new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: baseCurrency,
      currencyDisplay: 'narrowSymbol',
      notation: 'compact',
      maximumSignificantDigits: 3,
    }).format(value);

  const periodLabel = `${format(startDate, 'MMM d, yyyy')} – ${format(
    endDate,
    'MMM d, yyyy',
  )}`;

  return (
    <main className="mx-auto w-full max-w-7xl space-y-6 p-2 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold">Contributions</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Deposits and withdrawals over time. Transfers are excluded.
          </p>
        </div>
        <div className="w-64">
          <Popover open={accountFilterOpen} onOpenChange={setAccountFilterOpen}>
            <PopoverTrigger
              render={
                <Button
                  type="button"
                  variant="outline"
                  className="w-full justify-between"
                  aria-label="Filter by account"
                  aria-busy={!accountFilterReady}
                  disabled={!accountFilterReady}
                />
              }
            >
              <span className="truncate">{selectedAccountName}</span>
              <ChevronDown className="ms-2 h-4 w-4 shrink-0 opacity-50" />
            </PopoverTrigger>
            <PopoverContent className="w-64 p-0" align="start">
              <Command>
                <CommandInput placeholder="Search groups and accounts..." />
                <CommandList>
                  <CommandEmpty>No groups or accounts found.</CommandEmpty>
                  <CommandGroup>
                    <CommandItem
                      value="All Accounts"
                      onSelect={() => {
                        setSelectedAccount('ALL');
                        setAccountFilterOpen(false);
                      }}
                    >
                      <Check
                        className={`h-4 w-4 ${
                          selectedAccount === 'ALL' ? 'opacity-100' : 'opacity-0'
                        }`}
                      />
                      All Accounts
                    </CommandItem>
                  </CommandGroup>
                  {accountGroups.length > 0 && (
                    <CommandGroup heading="Groups">
                      {accountGroups.map((group) => {
                        const value = getAccountGroupFilterValue(group.name);
                        return (
                          <CommandItem
                            key={value}
                            value={value}
                            keywords={[group.name]}
                            onSelect={() => selectAccountGroup(group.name)}
                          >
                            <Check
                              className={`h-4 w-4 ${
                                selectedAccount === value
                                  ? 'opacity-100'
                                  : 'opacity-0'
                              }`}
                            />
                            {group.name}
                          </CommandItem>
                        );
                      })}
                    </CommandGroup>
                  )}
                  {accounts.length > 0 && (
                    <CommandGroup heading="Accounts">
                      {accounts.map((account) => (
                        <CommandItem
                          key={account.id}
                          value={account.id}
                          keywords={[account.name, account.currency ?? '']}
                          onSelect={() => toggleAccount(account.id)}
                        >
                          <Check
                            className={`h-4 w-4 ${
                              selectedAccountIdSet.has(account.id)
                                ? 'opacity-100'
                                : 'opacity-0'
                            }`}
                          />
                          <span className="truncate">{account.name}</span>
                        </CommandItem>
                      ))}
                    </CommandGroup>
                  )}
                </CommandList>
              </Command>
            </PopoverContent>
          </Popover>
        </div>
      </header>

      <Card>
        <CardContent className="space-y-4 p-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap gap-1">
              {PRESETS.map((item) => (
                <button
                  key={item}
                  type="button"
                  aria-pressed={preset === item}
                  disabled={!periodSelectionReady}
                  className={`rounded px-3 py-1.5 text-sm ${
                    preset === item
                      ? 'bg-primary text-primary-foreground'
                      : 'text-muted-foreground hover:bg-muted'
                  } disabled:cursor-not-allowed disabled:opacity-50`}
                  onClick={() => setPreset(item)}
                >
                  {item === 'CUSTOM' ? 'Custom' : item}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                aria-label="Previous period"
                disabled={!periodSelectionReady || preset === 'ALL'}
                className="rounded border p-2 disabled:cursor-not-allowed disabled:opacity-40"
                onClick={() => handleStep(-1)}
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <span className="min-w-44 text-center text-sm">{periodLabel}</span>
              <button
                type="button"
                aria-label="Next period"
                disabled={!periodSelectionReady || !canStepForward}
                className="rounded border p-2 disabled:cursor-not-allowed disabled:opacity-40"
                onClick={() => handleStep(1)}
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>

          {preset === 'CUSTOM' && (
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <label className="flex items-center gap-2">
                From
                <input
                  aria-label="Custom range start"
                  className="rounded border bg-background px-2 py-1"
                  type="date"
                  disabled={!periodSelectionReady}
                  max={todayString}
                  value={customStart}
                  onChange={(event) =>
                    setCustomStart(
                      event.target.value > todayString
                        ? todayString
                        : event.target.value,
                    )
                  }
                />
              </label>
              <label className="flex items-center gap-2">
                To
                <input
                  aria-label="Custom range end"
                  className="rounded border bg-background px-2 py-1"
                  type="date"
                  disabled={!periodSelectionReady}
                  max={todayString}
                  value={customEnd}
                  onChange={(event) =>
                    setCustomEnd(
                      event.target.value > todayString
                        ? todayString
                        : event.target.value,
                    )
                  }
                />
              </label>
            </div>
          )}
        </CardContent>
      </Card>

      {loadError && (
        <div
          className="rounded-md border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive"
          role="alert"
        >
          Could not load contribution data: {loadError}
        </div>
      )}
      {currencyConversionError && (
        <div
          className="rounded-md border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive"
          role="alert"
        >
          Could not convert contribution amounts to {baseCurrency}:{' '}
          {currencyConversionError}
        </div>
      )}
      {unconvertedEventCount > 0 && (
        <div
          className="rounded-md border border-amber-500/50 bg-amber-500/10 p-4 text-sm"
          role="status"
        >
          {unconvertedEventCount} contribution
          {unconvertedEventCount === 1 ? '' : 's'} could not be converted to{' '}
          {baseCurrency} and {unconvertedEventCount === 1 ? 'was' : 'were'} omitted
          from the chart.
        </div>
      )}
      {settingsError && (
        <div
          className="rounded-md border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive"
          role="alert"
        >
          Could not load base currency settings: {settingsError}. Values are
          currently formatted as {baseCurrency}.
        </div>
      )}
      {accountFilterError && (
        <div
          className="rounded-md border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive"
          role="alert"
        >
          Could not load or save the account selection: {accountFilterError}
        </div>
      )}
      {periodSelectionError && (
        <div
          className="rounded-md border border-destructive/50 bg-destructive/10 p-4 text-sm text-destructive"
          role="alert"
        >
          Could not load or save the chart period: {periodSelectionError}
        </div>
      )}

      <section
        aria-label="Contribution summary"
        className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4"
      >
        {[
          { label: 'Deposits', value: summary.deposits },
          { label: 'Withdrawals', value: -summary.withdrawals },
          { label: 'Net contributions', value: summary.net },
          { label: 'Cumulative contributions', value: summary.cumulative },
        ].map((item) => (
          <Card key={item.label}>
            <CardContent className="p-5">
              <p className="text-sm text-muted-foreground">{item.label}</p>
              <p className="mt-2 text-xl font-semibold">
                {formatCurrency(item.value)}
              </p>
            </CardContent>
          </Card>
        ))}
      </section>

      <Card>
        <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-4 p-3 sm:p-6">
          <div>
            <CardTitle>Contribution history</CardTitle>
            <p className="mt-1 text-sm text-muted-foreground">{periodLabel}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-md border p-1">
              {(['MONTHLY', 'ANNUAL'] as const).map((value) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={granularity === value}
                  className={`rounded px-3 py-1 text-sm ${
                    granularity === value
                      ? 'bg-muted font-medium'
                      : 'text-muted-foreground'
                  }`}
                  onClick={() => setGranularity(value)}
                >
                  {value === 'MONTHLY' ? 'Monthly' : 'Annual'}
                </button>
              ))}
            </div>
            <button
              type="button"
              aria-pressed={showCumulative}
              className={`rounded-md border px-3 py-1.5 text-sm ${
                showCumulative
                  ? 'bg-muted font-medium'
                  : 'text-muted-foreground'
              }`}
              onClick={() => setShowCumulative((visible) => !visible)}
            >
              Cumulative line
            </button>
            <button
              type="button"
              aria-pressed={showAccountValue}
              className={`rounded-md border px-3 py-1.5 text-sm ${
                showAccountValue
                  ? 'bg-muted font-medium'
                  : 'text-muted-foreground'
              }`}
              onClick={() => setShowAccountValue((visible) => !visible)}
            >
              Total accounts value
            </button>
            {(selectedAccountGroup !== null || chartAccountIds.length > 1) && (
              <button
                type="button"
                aria-pressed={showAccountBreakdown}
                className={`rounded-md border px-3 py-1.5 text-sm ${
                  showAccountBreakdown
                    ? 'bg-muted font-medium'
                    : 'text-muted-foreground'
                }`}
                onClick={() =>
                  setShowAccountBreakdown((visible) => !visible)
                }
              >
                Split bars by account
              </button>
            )}
          </div>
        </CardHeader>
        <CardContent className="p-2 sm:p-6">
          {loading || currencyConversionLoading ? (
            <div className="flex h-80 items-center justify-center text-sm text-muted-foreground">
              Loading contributions…
            </div>
          ) : currencyConversionError ? (
            <div className="flex h-80 items-center justify-center text-sm text-muted-foreground">
              Contribution chart is unavailable until currency conversion succeeds.
            </div>
          ) : chartData.length === 0 ? (
            <div className="flex h-80 items-center justify-center text-sm text-muted-foreground">
              No deposits or withdrawals found for this period.
            </div>
          ) : (
            <>
              {accountValueLoading && (
                <p className="mb-2 text-sm text-muted-foreground">
                  Loading account value history…
                </p>
              )}
              {showAccountValue &&
              !accountValueLoading &&
              !accountValueError &&
              accountsWithValuationHistory < chartAccountIds.length &&
              chartData.some((bucket) => bucket.accountValue !== null) && (
                <p className="mb-2 text-sm text-muted-foreground">
                  Some selected accounts have no valuation history and are omitted from this total.
                </p>
              )}
              {accountValueError && (
                <p className="mb-2 text-sm text-destructive" role="alert">
                  Unable to load account value history: {accountValueError}
                </p>
              )}
              {showAccountValue &&
                !accountValueLoading &&
                !accountValueError &&
                !chartData.some((bucket) => bucket.accountValue !== null) && (
                  <p className="mb-2 text-sm text-muted-foreground">
                    No historical account values are available for this range.
                  </p>
                )}
              <div style={{ width: '100%', height: 320, minWidth: 0 }}>
                <ResponsiveContainer width="100%" height={320}>
                  <ComposedChart
                    data={chartData}
                    margin={{
                      top: 8,
                      right: 0,
                      bottom: 8,
                      left: 0,
                    }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} />
                    <XAxis
                      dataKey="label"
                      padding={{ left: 0, right: 0 }}
                      minTickGap={16}
                      tick={{ fontSize: 10 }}
                    />
                    <YAxis
                      yAxisId={0}
                      domain={barYAxisDomain}
                      ticks={barYAxisTicks}
                      tickFormatter={formatAxisCurrency}
                      tick={{ fontSize: 9, fill: 'var(--chart-1)' }}
                      tickLine={false}
                      axisLine={false}
                      tickMargin={4}
                      width={40}
                    />
                    {(showCumulative || showAccountValue) && (
                      <YAxis
                        yAxisId="overlay"
                        orientation="right"
                        domain={overlayYAxisDomain}
                        ticks={overlayYAxisTicks}
                        tickFormatter={formatAxisCurrency}
                        tick={{ fontSize: 9, fill: 'var(--muted-foreground)' }}
                        tickLine={false}
                        axisLine={false}
                        tickMargin={4}
                        width={40}
                      />
                    )}
                    <Tooltip
                      content={({ active, payload, label }) => {
                        if (!active || !payload?.length) return null;

                        const overlayEntries = payload.filter(
                          (entry) =>
                            entry.name === 'Cumulative contributions' ||
                            entry.name === 'Total accounts value',
                        );
                        const accountEntries = payload.filter(
                          (entry) =>
                            entry.name !== 'Cumulative contributions' &&
                            entry.name !== 'Total accounts value',
                        );

                        return (
                          <div className="min-w-40 rounded-md border bg-background p-3 text-sm shadow-md">
                            <p className="mb-2 font-medium">{String(label)}</p>
                            <div className="space-y-1">
                              {accountEntries.map((entry, index) => (
                                <div
                                  key={`${String(entry.name)}-${index}`}
                                  className="flex items-center justify-between gap-4"
                                >
                                  <span className="flex items-center gap-2">
                                    <span
                                      className="h-2.5 w-2.5 rounded-sm"
                                      style={{ backgroundColor: entry.color }}
                                    />
                                    {entry.name}
                                  </span>
                                  <span>
                                    {entry.value === null ||
                                    entry.value === undefined
                                      ? 'No data'
                                      : formatCurrency(
                                          Number(entry.value),
                                          true,
                                        )}
                                  </span>
                                </div>
                              ))}
                            </div>
                            {overlayEntries.length > 0 && (
                              <div className="mt-2 space-y-1 border-t pt-2">
                                {overlayEntries.map((entry, index) => (
                                  <div
                                    key={`${String(entry.name)}-${index}`}
                                    className="flex items-center justify-between gap-4"
                                  >
                                    <span className="flex items-center gap-2">
                                      <span
                                        className="h-0.5 w-3"
                                        style={{
                                          backgroundColor: entry.color,
                                        }}
                                      />
                                      {entry.name}
                                    </span>
                                    <span>
                                      {entry.value === null ||
                                      entry.value === undefined
                                        ? 'No data'
                                        : formatCurrency(
                                            Number(entry.value),
                                            true,
                                          )}
                                    </span>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      }}
                    />
                    {showAccountValue && (
                      <Area
                        yAxisId="overlay"
                        type="monotone"
                        dataKey="accountValue"
                        name="Total accounts value"
                        stroke="var(--chart-3)"
                        strokeWidth={2}
                        fill="var(--chart-3)"
                        fillOpacity={0.16}
                        connectNulls={false}
                      />
                    )}
                    <CartesianGrid
                      horizontalValues={[0]}
                      vertical={false}
                      stroke="currentColor"
                      strokeOpacity={0.35}
                    />
                    {accountBreakdownActive
                      ? chartAccountIds.map((accountId, index) => {
                          const account = accounts.find(
                            (item) => item.id === accountId,
                          );
                          return (
                            <Bar
                              key={accountId}
                              yAxisId={0}
                              dataKey={(bucket: ChartBucket) =>
                                bucket.accountNets[accountId] ?? 0
                              }
                              name={account?.name ?? accountId}
                              stackId="account-contributions"
                              fill={getAccountChartColor(index)}
                            />
                          );
                        })
                      : (
                          <Bar
                            yAxisId={0}
                            dataKey="net"
                            name="Net contributions"
                            radius={[3, 3, 0, 0]}
                            fill="var(--chart-1)"
                          />
                        )}
                    {showCumulative && (
                      <Line
                        yAxisId="overlay"
                        type="monotone"
                        dataKey="cumulative"
                        name="Cumulative contributions"
                        stroke="var(--chart-2)"
                        strokeWidth={2}
                        strokeDasharray="6 4"
                        dot={false}
                      />
                    )}
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
              <div className="mt-3 flex flex-wrap gap-4 text-sm">
                {accountBreakdownActive
                  ? chartAccountIds.map((accountId, index) => {
                      const account = accounts.find(
                        (item) => item.id === accountId,
                      );
                      return (
                        <span
                          key={accountId}
                          className="flex items-center gap-2"
                        >
                          <span
                            className="h-3 w-3 rounded-sm"
                            style={{
                              backgroundColor: getAccountChartColor(index),
                            }}
                          />
                          {account?.name ?? accountId}
                        </span>
                      );
                    })
                  : (
                      <span className="flex items-center gap-2">
                        <span
                          className="h-3 w-3 rounded-sm"
                          style={{ backgroundColor: 'var(--chart-1)' }}
                        />
                        Net contributions (deposits − withdrawals)
                      </span>
                    )}
                {showCumulative && (
                  <span className="flex items-center gap-2">
                    <span
                      className="h-0.5 w-3"
                      style={{ backgroundColor: 'var(--chart-2)' }}
                    />
                    Cumulative contributions
                  </span>
                )}
                {showAccountValue && (
                  <span className="flex items-center gap-2">
                    <span
                      className="h-3 w-3 rounded-sm"
                      style={{
                        backgroundColor: 'var(--chart-3)',
                        opacity: 0.65,
                      }}
                    />
                    Total accounts value
                  </span>
                )}
              </div>
            </>
          )}
        </CardContent>
      </Card>
    </main>
  );
}

export function enable(ctx: AddonContext) {
  ctx.router.add({
    id: 'contributions-chart',
    path: '/addons/contributions-chart',
    component: () => <ContributionsPage ctx={ctx} />,
  });
}
