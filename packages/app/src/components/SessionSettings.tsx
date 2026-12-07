import { useEffect, useState } from "react";
import { Button } from "@arco-design/web-react";
import { useTranslation } from "../i18n";
import { useAuthStore } from "../stores/authStore";
import {
  MAX_SESSION_DAYS,
  validSessionDays,
} from "../services/auth/TokenManager";

const presets = [7, 30, 365];
export function SessionSettings() {
  const { t } = useTranslation();
  const days = useAuthStore((state) => state.sessionDurationDays);
  const save = useAuthStore((state) => state.setSessionDurationDays);
  const [choice, setChoice] = useState(
    presets.includes(days) ? String(days) : "custom",
  );
  const [custom, setCustom] = useState(String(days));
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    setChoice(presets.includes(days) ? String(days) : "custom");
    setCustom(String(days));
  }, [days]);
  const apply = async (value: number) => {
    setSaving(true);
    try {
      if (!(await save(value)))
        setChoice(presets.includes(days) ? String(days) : "custom");
    } finally {
      setSaving(false);
    }
  };
  const valid = custom.trim() !== "" && validSessionDays(Number(custom));
  return (
    <div className="gp-session-settings">
      <div className="gp-setting-row">
        <div>
          <h3 id="session-duration-label">{t("认证有效期")}</h3>
          <p id="session-duration-description">
            {t(
              "每次打开或返回应用时，自动续期至所选天数。超过该时间未使用需重新登录。",
            )}
          </p>
        </div>
        <select
          aria-labelledby="session-duration-label"
          aria-describedby="session-duration-description"
          value={choice}
          disabled={saving}
          onChange={(event) => {
            const value = event.target.value;
            setChoice(value);
            if (value !== "custom") void apply(Number(value));
          }}
        >
          {presets.map((value) => (
            <option key={value} value={value}>
              {t("{{days}} 天", { days: value })}
            </option>
          ))}
          <option value="custom">{t("自定义")}</option>
        </select>
      </div>
      {choice === "custom" && (
        <div className="gp-session-custom">
          <label htmlFor="session-custom-days">{t("自定义天数")}</label>
          <input
            id="session-custom-days"
            type="number"
            min={1}
            max={MAX_SESSION_DAYS}
            step={1}
            value={custom}
            disabled={saving}
            aria-invalid={!valid}
            aria-describedby="session-custom-hint"
            onChange={(event) => setCustom(event.target.value)}
          />
          <Button
            loading={saving}
            disabled={!valid || saving}
            onClick={() => void apply(Number(custom))}
          >
            {t("保存")}
          </Button>
          <small id="session-custom-hint">
            {t("请输入 1 至 3650 的整数天")}
          </small>
        </div>
      )}
      <p className="gp-session-note">
        {t("当前有效期：{{days}} 天，设置自动保存在当前设备。", { days })}
      </p>
      <p className="gp-session-note">
        {t(
          "此设置控制本地登录保持时间。支持续期的 GitHub 授权会自动刷新；手动 Token 过期或授权被撤销时需重新授权。",
        )}
      </p>
    </div>
  );
}
