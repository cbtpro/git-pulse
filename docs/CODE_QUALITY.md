# 代码扫描与指标核验

本项目接入本机共享的 GitLab、GitLab CI 与 SonarQube。平台部署目录为 `/Volumes/WD_BLACK/docker/shared-devops`，独立于应用仓库；密码和令牌仅保存在该目录的受限权限文件中，不进入 Git。

- GitLab：<http://127.0.0.1:8929/root/mahe>，私有项目，关闭公开注册。
- SonarQube：<http://localhost:19000/dashboard?id=mahe>，私有项目。
- 原 GitHub `origin` 不变。扫描快照使用平台目录下的独立检出，不会替用户提交或推送应用工作区。

## 流水线

`.gitlab-ci.yml` 依次运行三个阶段。`linux` Runner 使用 Docker executor，执行类型检查、ESLint、前端测试及 Node 脚本测试并生成 LCOV。`macos` Runner 使用受信任的本机 shell executor，运行 SwiftLint、真实 iOS Simulator SDK 类型检查、ShellCheck、Clippy 与 Rust 单元测试覆盖率。原生阶段还启动独立端口的 Vite，验证英文 / 日文在四种宽度的设置页和删除确认框，保存截图并在退出时清理该服务。最后在 macOS 上执行 SonarScanner，以减少 Docker 虚拟机中的 JVM 内存占用。

本机 shell Runner 与 Docker socket Runner 均只允许受信任的私有项目使用。不得允许未知用户、公开 fork 或不可信合并请求在它们上面执行代码。

| 范围                                                | 检查方式                                       | 覆盖率来源及限制                                                                        |
| --------------------------------------------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------- |
| TypeScript / JavaScript                             | Sonar、ESLint、TypeScript、Vitest / Node tests | Vitest V8 与 c8 LCOV，未执行的源码也纳入分母                                            |
| Rust                                                | Sonar Rust 社区插件、Clippy                    | `cargo llvm-cov --lib`；仅宿主目标，不能推断 iOS / Android 条件分支的运行覆盖率         |
| Swift                                               | SwiftLint、iOS SDK `swiftc -typecheck`         | 社区版 Sonar 无 Swift 语义分析，未采集 Swift 运行覆盖率；不报告为 100% 或已完整语义扫描 |
| Kotlin / Gradle、CSS、HTML、XML                     | Sonar                                          | 静态分析；不等同于 Android 构建或真机验证                                               |
| Shell                                               | ShellCheck                                     | 不采集 Shell 运行覆盖率                                                                 |
| Ruby `Podfile`、Groovy Gradle 入口                  | Ruby 语法检查；Gradle 入口人工核对并分类披露   | 当前服务没有相应语义分析器，不计作完整语义分析                                          |
| YAML 等配置、生成桥接文件、Gradle 包装脚本、`.d.ts` | 在清单中分类披露                               | 不当作通过语义扫描的业务代码                                                            |

Rust 插件固定为 `1.8.1.3395`，安装时核验 SHA-256。分析器规则保持启用；误报逐项记录场景和依据后处理，不通过全局关闭规则或排除业务源码使指标变绿。

## 避免漏扫与失真

`node scripts/quality/inventory.mjs` 使用 Git 清单纳入已暂存、未暂存与未跟踪且未忽略的代码，保存每个代码文件的语言、测试属性和 SHA-256；其余文档、数据、配置和资源单独列入 `nonCodeFiles`，不静默遗漏。被 Git 忽略的密钥、依赖和构建产物不会上传。扫描器使用显式文件清单，避免递归遍历多 GB 的原生构建目录。

`prepare-coverage.mjs` 将各工具的 LCOV 路径统一为仓库相对路径。空报告或指向不存在文件的报告立即失败，不能把导入失败解释成真实的零覆盖率。

`sonar-audit.mjs` 通过只读令牌分页读取 Sonar 实际索引的生产文件与测试文件，与清单逐项核对；受支持源码漏扫、Swift / Shell 原生报告缺失、原生违规、Sonar Bug / 漏洞或质量门禁失败，都会使作业失败。报告同时列出不能进行 Sonar 语义分析的文件和覆盖率限制。扫描器日志中的解析错误等分析错误也会使作业失败，不能仅凭文件已索引就视为完整分析。

首扫没有新代码基线时，绿色门禁不能说明覆盖率达标。应同时检查总体覆盖率、新代码覆盖率、漏洞 / Bug、重复率、文件数量，以及扫描日志中的报告导入警告。保留 `Sonar way` 的新代码覆盖率要求，不为通过流水线调低阈值。

## 报告

CI 保留 `artifacts/code-quality/` 下的 LCOV、原生报告、文件清单、`sonar-components.json`、`sonar-issues.json` 和 `scan-audit.json`，有效期 14 天。`.scannerwork/report-task.txt` 可关联服务端分析任务。总体覆盖率与某一种语言的单独覆盖率分母不同，不能混用。

在 GitLab 项目 CI/CD 变量中配置 `SONAR_TOKEN`（项目分析令牌）与 `SONAR_AUDIT_TOKEN`（仅 Browse / SeeSource）。两者均应 masked，不能写入 YAML、日志或应用客户端。宿主 Runner 的扫描器绝对路径、Java 和 Node 路径配置在平台目录的 Runner 配置中。
