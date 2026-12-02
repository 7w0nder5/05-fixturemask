# FixtureMask

FixtureMask 按明确的 [RFC 6901 JSON Pointer](https://www.rfc-editor.org/rfc/rfc6901) 策略处理普通 JSON 测试夹具。它只替换策略声明的值，保留所有未命中源码字节，也不会猜测哪些字段敏感。

这是一个零运行时依赖的 Node.js 命令行工具。它不向网络发送数据，也不覆盖输入文件或已存在的输出文件。

## 快速开始

FixtureMask 需要 Node.js 20 或更高版本。

```sh
git clone https://github.com/7w0nder5/05-fixturemask.git
cd 05-fixturemask
npm ci --ignore-scripts
npm test
```

只列出所有指针及 JSON 类型，不输出值：

```sh
node ./src/cli.js pointers ./examples/customer.raw.json
```

生成新的脱敏夹具：

```sh
node ./src/cli.js apply ./examples/customer.raw.json \
  --policy ./examples/policy.json \
  --output ./customer.masked.json
```

核验夹具是否包含策略中的全部替换值：

```sh
node ./src/cli.js check ./customer.masked.json \
  --policy ./examples/policy.json
```

从仓库安装后，也可通过 `fixturemask` 可执行命令使用相同参数。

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

夹具和策略必须是严格 UTF-8 JSON。重复对象成员名会被拒绝。输入上限为 10 MiB，策略上限为 1 MiB，嵌套上限为 256 层容器。

在支持的本地文件系统上，输出创建既不覆盖也具备原子性：FixtureMask 先在同一目录写入并同步私有临时文件，再通过硬链接发布。目标已存在或文件系统不支持硬链接时，命令直接失败，不采用可能覆盖数据的降级方案。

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
