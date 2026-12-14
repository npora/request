import type {
  OpenTelemetryMeter, OpenTelemetryCounter,
  OpenTelemetryHistogram, OpenTelemetryMetricAttributes
} from './openTelemetryMetricsPlugin'

export function safeCreateCounter(
  meter: OpenTelemetryMeter,
  name: string,
  unit: string
): OpenTelemetryCounter | undefined {
  try {
    return meter.createCounter(name, { unit })
  } catch {
    return undefined
  }
}

export function safeCreateUpDownCounter(
  meter: OpenTelemetryMeter,
  name: string,
  unit: string
): OpenTelemetryCounter | undefined {
  try {
    return meter.createUpDownCounter(name, { unit })
  } catch {
    return undefined
  }
}

export function safeCreateHistogram(
  meter: OpenTelemetryMeter,
  name: string,
  unit: string
): OpenTelemetryHistogram | undefined {
  try {
    return meter.createHistogram(name, { unit })
  } catch {
    return undefined
  }
}

export function safeAdd(
  instrument: OpenTelemetryCounter | undefined,
  value: number,
  attributes: OpenTelemetryMetricAttributes
): void {
  try {
    instrument?.add(value, attributes)
  } catch {
    // Metrics exporters cannot affect requests.
  }
}

export function safeRecord(
  instrument: OpenTelemetryHistogram | undefined,
  value: number,
  attributes: OpenTelemetryMetricAttributes
): void {
  try {
    instrument?.record(value, attributes)
  } catch {
    // Metrics exporters cannot affect requests.
  }
}
