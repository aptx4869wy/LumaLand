/**
 * 组件 this 的类型辅助。
 * TrivialInstance 上的 data 是无类型的，这里提供带类型的版本，避免在组件里到处写类型断言。
 */
type Props = WechatMiniprogram.Component.PropertyOption;
type Behaviors = WechatMiniprogram.Component.BehaviorOption;

/** data 为 D 的组件实例（data 中包含 properties 映射来的字段） */
export type WithData<D extends WechatMiniprogram.Component.DataOption> = WechatMiniprogram.Component.Instance<
  D,
  Props,
  WechatMiniprogram.Component.MethodOption,
  Behaviors
>;

/** 需要调用自身其他方法（M）的组件实例，data 不作类型约束 */
export type WithMethods<M extends WechatMiniprogram.Component.MethodOption> = WechatMiniprogram.Component.Instance<
  WechatMiniprogram.IAnyObject,
  Props,
  M,
  Behaviors
>;
