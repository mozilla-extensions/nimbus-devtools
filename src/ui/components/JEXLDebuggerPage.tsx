import {
  ChangeEvent,
  FC,
  useState,
  useCallback,
  useEffect,
  useMemo,
  useRef,
} from "react";
import {
  Badge,
  Container,
  Row,
  Col,
  Form,
  Button,
  Tooltip,
  OverlayTrigger,
  TooltipProps,
  Alert,
} from "react-bootstrap";
import { useLocation } from "react-router-dom";

import { useToastsContext } from "../hooks/useToasts";
import { debugJexl, DebugJexlResult } from "../utils/jexlParser";
import { debounce } from "../utils/functional";

type FieldType = "object" | "string" | "boolean" | "number" | "Date";
type FormDataValue = string | boolean;

type OnChangeFn = {
  (key: string, value: boolean, fieldType: "boolean"): void;
  (key: string, value: string, fieldType: Exclude<FieldType, "boolean">): void;
};

type ContextFieldProps<TValue extends FormDataValue> = {
  fieldType: TValue extends boolean ? "boolean" : Exclude<FieldType, "boolean">;
  onChange: OnChangeFn;
  contextKey: string;
  value: TValue;
};

const getFieldType = (value: ClientContextValue): FieldType => {
  switch (typeof value) {
    case "string":
      return "string";
    case "number":
      return "number";
    case "boolean":
      return "boolean";
    case "object":
      if (value instanceof Date) {
        return "Date";
      } else {
        return "object";
      }
    case "undefined":
      return "object";
  }
};

function ContextField<TValue extends FormDataValue>({
  fieldType,
  onChange,
  contextKey,
  value,
}: ContextFieldProps<TValue>) {
  const handleChange = useCallback(
    (e: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      if (fieldType === "boolean") {
        onChange(contextKey, (e.target as HTMLInputElement).checked, fieldType);
      } else {
        onChange(contextKey, e.target.value, fieldType);
      }
    },
    [onChange, contextKey, fieldType],
  );

  switch (fieldType) {
    case "number":
      return (
        <Form.Control
          type="number"
          value={value as string}
          onChange={handleChange}
          className="p-3 w-50 grey-border short-text"
          id={`context.${contextKey}`}
        />
      );

    case "string":
      return (
        <Form.Control
          type="text"
          value={value as string}
          onChange={handleChange}
          className="p-3 grey-border short-text"
          id={`context.${contextKey}`}
        />
      );

    case "boolean":
      return (
        <Form.Check
          type="checkbox"
          className="short-text d-flex align-items-center"
        >
          <Form.Check.Input
            type="checkbox"
            checked={value as boolean}
            onChange={handleChange}
            id={`context.${contextKey}`}
            className="mt-0 large-checkbox grey-border"
          />
        </Form.Check>
      );

    case "Date":
      return (
        <Form.Control
          type="datetime-local"
          step="1"
          value={value as string}
          onChange={handleChange}
          className="p-3 w-50 grey-border short-text"
          id={`context.${contextKey}`}
        />
      );

    case "object":
      return (
        <Form.Control
          as="textarea"
          value={value as string}
          onChange={handleChange}
          className="p-3 grey-border long-text font-monospace"
          placeholder="null"
          spellCheck={false}
          id={`context.${contextKey}`}
        />
      );

    default:
      console.error(`Unexpected fieldType: ${fieldType} for ${contextKey}`);
      return null;
  }
}

type JEXLDebuggerPageState = {
  jexlExpression?: string;
};

type EvalState =
  | ({ ok: true } & DebugJexlResult)
  | { ok: false; error: string };

const JEXLDebuggerPage: FC = () => {
  const { state: locationState } = useLocation() as {
    state: JEXLDebuggerPageState | null;
  };

  const { addToast } = useToastsContext();
  const [clientContext, setClientContext] = useState<ClientContext | null>();
  const [contextOverrides, setContextOverrides] = useState<
    Record<string, ClientContextValue>
  >({});
  const [formData, setFormData] = useState<Record<string, FormDataValue>>({});
  const [jexlExpression, setJexlExpression] = useState(
    locationState?.jexlExpression ?? "",
  );
  const requiresEval = useRef(!!locationState?.jexlExpression);
  const [evalResult, setEvalResult] = useState<EvalState | null>(null);

  const fetchClientContext = useCallback(async () => {
    await browser.experiments.nimbus.getClientContext().then(
      (context) => {
        setClientContext(context);
        setContextOverrides({});
        setFormData(
          Object.fromEntries(
            Object.entries(context.values).map(([key, value]) => {
              let formValue: FormDataValue;
              const fieldType = getFieldType(value);

              switch (fieldType) {
                case "string":
                  formValue = value as string;
                  break;
                case "boolean":
                  formValue = value as boolean;
                  break;
                case "number":
                  formValue = (value as number).toString();
                  break;
                case "Date":
                  formValue = (value as Date).toISOString().slice(0, 19);
                  break;
                case "object":
                  if (typeof value === "undefined") {
                    formValue = "undefined";
                  } else {
                    formValue = JSON.stringify(value, null, 2);
                  }
                  break;
              }
              return [key, formValue];
            }),
          ),
        );
      },
      (error) =>
        addToast({
          message: `Error fetching client context: ${(error as Error).message ?? String(error)}`,
          variant: "danger",
        }),
    );
  }, [addToast]);

  const handleExpressionChange = useCallback(
    (event: ChangeEvent<HTMLTextAreaElement>) => {
      setJexlExpression(event.target.value);
    },
    [],
  );

  const evaluateExpression = useCallback(() => {
    debugJexl(jexlExpression, {
      ...clientContext?.values,
      ...contextOverrides,
    }).then(
      (result) => setEvalResult({ ...result, ok: true }),
      (error) => {
        setEvalResult({
          error: error instanceof Error ? error.message : String(error),
          ok: false,
        });
      },
    );
  }, [jexlExpression, contextOverrides, clientContext]);

  const parseAndSetContext = useMemo(() => {
    return debounce((key: string, value: string, isNumber: boolean) => {
      if (isNumber) {
        const numVal = parseInt(value);
        if (!isNaN(numVal)) {
          setContextOverrides((prevContext) => ({
            ...prevContext,
            [key]: numVal,
          }));
        } else {
          addToast({
            message: "Error changing context: Value entered must be a number",
            variant: "danger",
          });
        }
      } else {
        try {
          const parsedValue =
            value.trim() === "undefined"
              ? undefined
              : (JSON.parse(value) as ClientContextValue);
          setContextOverrides((prevContext) => ({
            ...prevContext,
            [key]: parsedValue,
          }));
        } catch (error) {
          addToast({
            message: `Error changing context: ${(error as Error).message ?? String(error)}`,
            variant: "danger",
          });
        }
      }
    }, 1000);
  }, [addToast]);

  const handleContextChange = useCallback<OnChangeFn>(
    (key: string, value: FormDataValue, fieldType: FieldType) => {
      switch (fieldType) {
        case "object":
          parseAndSetContext(key, String(value), false);
          break;

        case "number":
          parseAndSetContext(key, String(value), true);
          break;

        case "boolean":
          setContextOverrides((prevContext) => ({
            ...prevContext,
            [key]: value,
          }));
          break;

        case "Date":
          setContextOverrides((prevContext) => ({
            ...prevContext,
            [key]: new Date(value as string),
          }));
          break;

        case "string":
          setContextOverrides((prevContext) => ({
            ...prevContext,
            [key]: value,
          }));
          break;
      }
      setFormData((prevContext) => ({
        ...prevContext,
        [key]: value,
      }));
    },
    [parseAndSetContext],
  );

  const { unreportedAttrs, unreportedPrefs } = useMemo(() => {
    const unreportedAttrs: string[] = [];
    const unreportedPrefs: string[] = [];

    if (evalResult?.ok && clientContext) {
      unreportedAttrs.push(
        ...Array.from(evalResult.attrs.values()).filter(
          (attr) => !clientContext.attrs.includes(attr),
        ),
      );

      unreportedPrefs.push(
        ...Array.from(evalResult.prefs.values()).filter(
          (pref) => !clientContext.prefs.includes(pref),
        ),
      );
    }

    return {
      unreportedAttrs: unreportedAttrs.length ? unreportedAttrs : null,
      unreportedPrefs: unreportedPrefs.length ? unreportedPrefs : null,
    };
  }, [evalResult, clientContext]);

  useEffect(() => {
    void fetchClientContext();
  }, [fetchClientContext]);

  useEffect(() => {
    // On the first render that we've got a valid client context attempt to
    // evaluate the initial expression.
    if (requiresEval.current && clientContext) {
      requiresEval.current = false;
      void evaluateExpression();
    }
  }, [clientContext, evaluateExpression]);

  return (
    <Container className="main-content">
      <Row className="justify-content-start pb-2 px-2 pt-3">
        <Col>
          <h2 className="primary-fg fs-4 mb-3">JEXL Filter Expression</h2>
          <Form.Control
            as="textarea"
            value={jexlExpression}
            onChange={handleExpressionChange}
            placeholder="Enter JEXL expression here"
            className="text-input rounded p-3 font-monospace fs-6 grey-border"
            rows={8}
            spellCheck={false}
          />
          <Button
            onClick={evaluateExpression}
            className="mt-2 py-2 px-4 fs-6 border-0 w-100 rounded text-white dark-button"
          >
            Evaluate
          </Button>
        </Col>
      </Row>
      <hr className="section-line mx-2 mb-2 mt-1" />
      <Row className="justify-content-start p-2">
        <Col>
          {unreportedAttrs && (
            <Alert variant="warning">
              <Alert.Heading>
                Targeting Expression includes Unreported Attributes
              </Alert.Heading>
              <p>
                This targeting expression includes attributes that are not
                reported in Nimbus targeting context telemetry and are not
                indexed by Experimenter:
              </p>
              <ul>
                {unreportedAttrs.map((attr) => (
                  <li key={attr}>
                    <code>{attr}</code>
                  </li>
                ))}
              </ul>
              <p>
                If you need to use these attributes in targeting, please follow
                these{" "}
                <a href="https://experimenter.info/platform-guides/desktop/targeting/#adding-new-targeting-options">
                  instructions
                </a>
                .
              </p>
            </Alert>
          )}
          {unreportedPrefs && (
            <Alert variant="warning">
              <Alert.Heading>
                Targeting Expression includes Unreported Prefs
              </Alert.Heading>
              <p>
                This targeting expression includes prefs that are not reported
                in Nimbus targeting context telemetry and are not indexed by
                Experimenter:
              </p>
              <ul>
                {unreportedPrefs.map((pref) => (
                  <li key={pref}>
                    <code>{pref}</code>
                  </li>
                ))}
              </ul>
              <p>
                If you need to use these prefs in targeting, please follow these{" "}
                <a href="https://experimenter.info/platform-guides/desktop/targeting/#adding-new-targeting-options">
                  instructions
                </a>
                .
              </p>
            </Alert>
          )}
          <h2 className="primary-fg fs-4 mb-3">Output</h2>
          {evalResult ? (
            evalResult.ok ? (
              <pre className="fs-6 mb-3">{evalResult.value}</pre>
            ) : (
              <p>Could not evaluate JEXL: {evalResult.error}</p>
            )
          ) : null}
          {evalResult?.ok && evalResult.falseExprs.length > 0 ? (
            <>
              <h3 className="primary-fg fs-5">False sub-expressions</h3>
              <p>The following sub-expressions evaluated to false:</p>
              <ul>
                {evalResult.falseExprs.map((value, i) => (
                  <li key={i} className="font-monospace">
                    {value}
                  </li>
                ))}
              </ul>
            </>
          ) : null}
        </Col>
      </Row>
      <hr className="section-line mx-2 mb-2 mt-0" />
      <Row className="justify-content-start pb-2 px-2 pt-1">
        <Col>
          <h2 className="primary-fg fs-4 mb-3">Client Context</h2>
          <Button
            onClick={fetchClientContext}
            className="option-button primary-fg py-2 px-3 rounded small-font fw-bold mb-3 grey-border light-bg"
          >
            Reset Context
          </Button>
          {clientContext &&
            Object.entries(clientContext.values).map(([key]) => (
              <Row key={key} className="mb-2">
                <Col xs={3} className="d-flex align-items-center">
                  <Form.Label
                    htmlFor={`context.${key}`}
                    className="mb-0 font-monospace"
                  >
                    {key}
                  </Form.Label>
                  {clientContext.attrs.includes(key) || (
                    <OverlayTrigger
                      overlay={NotInMetricsWarning}
                      placement="bottom"
                    >
                      <span>
                        <Badge
                          bg="danger"
                          className="ms-1"
                          style={{ pointerEvents: "none" }}
                        >
                          !
                        </Badge>
                      </span>
                    </OverlayTrigger>
                  )}
                </Col>
                <Col xs={9}>
                  <ContextField
                    contextKey={key}
                    value={formData[key]}
                    onChange={handleContextChange}
                    fieldType={getFieldType(clientContext.values[key])}
                  />
                </Col>
              </Row>
            ))}
        </Col>
      </Row>
    </Container>
  );
};

function NotInMetricsWarning(props: TooltipProps): JSX.Element {
  return (
    <Tooltip {...props}>
      This attribute is not reported in Nimbus targeting context telemetry and
      is not indexed by Experimenter.
    </Tooltip>
  );
}

export default JEXLDebuggerPage;
