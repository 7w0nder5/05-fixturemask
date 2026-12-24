# FixtureMask · 把 API 响应做成能共享的测试样本

复现订单问题时，你想保留原始 JSON 的缩进、数字写法和订单金额，又得去掉客户邮箱。FixtureMask 只改 [策略文件](examples/policy.json) 指定的位置。示例把 `/customer/email` 换成 `masked@example.test`，保留订单金额 `42.5`。请自行检查未列入策略的敏感信息。

[English](README.md)

## 试用订单样本

在 Node.js 20 或更高版本中，按顺序运行以下命令。工具离线工作，拒绝覆盖已有文件。

只列出所有指针及 JSON 类型，不输出值：

```sh
node ./src/cli.js pointers ./examples/customer.raw.json
```

生成新的脱敏夹具：

```sh
node ./src/cli.js apply ./examples/customer.raw.json --policy ./examples/policy.json --output ./customer.masked.json
```

核验夹具是否包含策略中的全部替换值：

```sh
node ./src/cli.js check ./customer.masked.json --policy ./examples/policy.json
```

从仓库安装后，也可通过 `fixturemask` 可执行命令使用相同参数。

运行 `npm run demo` 可完成一次临时目录内的端到端核验：先确认原始 fixture 的三条规则全部失败，再应用策略、检查脱敏结果，并与仓库中的预期文件逐字节比较。脚本只输出退出码、数量和比较结果，不输出 fixture 值。

## 字段名里也有斜杠

对照输入和输出。键名 `display/name` 在指针中写成 `display~1name`。三处替换生效后，订单金额仍为 `42.5`。

[输入](examples/customer.raw.json) · [三条规则](examples/policy.json) · [预期输出](examples/customer.masked.json) · [源码定位](src/json-source.js)

## 策略格式

```json
{
  "schemaVersion": 1,
  "rules": [
    {
      "pointer": "/request/headers/authorization",
      "replacement": "[MASKED]",
      "expectedType": "string"
    }
  ]
}
```

顶层字段必须精确为 `schemaVersion` 和 `rules`。`schemaVersion` 必须使用精确的 JSON 数字词法 `1`；`1.0`、`1e0` 等数值等价写法会被拒绝。每条规则必须精确包含 `pointer`、`replacement` 和 `expectedType`。`rules` 必须是非空数组；`expectedType` 只能是 `object`、`array`、`string`、`number`、`boolean`、`null`，替换值必须具有对应的精确 JSON 类型。

指针区分大小写并按原文精确求值。FixtureMask 不做 Unicode 归一化，不接受 URI 片段、通配符或递归搜索。数组索引不能含前导零。重复指针和祖先/后代重叠会使整个策略无效。

## 命令与退出码

| 命令 | 成功 | 策略核验不符 | 调用、I/O、JSON 或策略错误 |
| --- | ---: | ---: | ---: |
| `pointers <input.json>` | `0` | — | `2` |
| `apply <input.json> --policy <policy.json> --output <output.json>` | `0` | — | `2` |
| `check <input.json> --policy <policy.json>` | `0` | `1` | `2` |

当指针缺失、类型不同或当前值不等于配置的替换值时，`check` 返回 `1`。

值比较不经过 JavaScript 浮点数转换。数值相等但写法不同的 JSON 数字视为相等；对象成员顺序不影响结果，数组顺序仍有意义；解码后的字符串按原文精确比较，不做 Unicode 归一化。

## 源码保留

`apply` 解析节点源码区间，并从文件末尾向前执行替换；它不会重新序列化整个夹具。因此，未命中的空白、换行、成员顺序、文件开头 UTF-8 BOM 和数字写法均保持不变。

夹具和策略必须是严格 UTF-8 JSON。重复对象成员名会被拒绝。输入上限为 10 MiB，策略上限为 1 MiB，嵌套上限为 256 层容器。每份输入都通过同一文件句柄完成有界读取，并在读取前后复核文件身份与状态；并发替换或内容变化会使操作失败。两次读取都会在校验前结束；如果两次读取都失败，输入文件的诊断固定优先。

在支持的本地文件系统上，输出创建既不覆盖也具备原子性：FixtureMask 先在同一目录写入并同步私有临时文件，再通过硬链接发布。目标已存在或文件系统不支持硬链接时，命令直接失败，不采用可能覆盖数据的降级方案。

如果输出已发布，但临时硬链接名称无法删除，`apply` 会报告 `CLEANUP_FAILED` 并指出该临时文件的精确路径。正式输出此时已经完整，但在临时名称被删除前，两个名称都指向同一份脱敏内容。

## 安全边界

FixtureMask 只处理明确列入策略的规则，不能证明未声明的夹具值不含秘密。分享生成文件前，请人工复核指针清单与策略。

诊断不会包含源值或替换值，但可以包含指针字符串、指针中的 JSON 成员名和文件路径。因此，日志与 `pointers` 输出也应按潜在敏感材料管理。完整边界和漏洞报告方式见 [SECURITY.md](SECURITY.md)。

## 开发验证

```sh
npm test
npm run test:coverage:gate
npm run check
npm run test:package
npm pack --dry-run
```

本项目使用 [MIT License](LICENSE)，版本记录见 [CHANGELOG.md](CHANGELOG.md)。


---

[全部项目](https://github.com/7w0nder5)　·　[持续集成](https://github.com/7w0nder5/05-fixturemask/actions)
